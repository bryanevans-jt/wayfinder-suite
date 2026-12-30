import { assertPortalMutation, jsonPortalError } from "@/lib/portal-auth";
import {
  clientAssignmentLockedByArchive,
  directorCanAccessClient,
  esClientReassignmentNeedsConfirm,
  loadClientEsAssigneeIds,
} from "@/lib/director-client-access";
import {
  clientInSupervisorScope,
  esUserAllowedForSupervisor,
  loadSupervisorScope,
  type SupervisorScope,
} from "@/lib/supervisor-client-scope";
import {
  caseloadAssigneeBypassesSupervisorTeamLink,
  caseloadAssigneeMutationGates,
  isCaseloadAssigneeRole,
} from "@/lib/caseload-assignee";
import { ensureClientDefaultSupervisor } from "@wayfinder/supabase/default-client-supervisor";
import { recordEsAssignmentChangedEvent } from "@wayfinder/supabase/es-assignment-audit";
import { recordEsClientAssignmentEvent } from "@wayfinder/supabase/es-client-assignment-events";
import {
  isAdminTierRole,
  isDirectorRole,
  isVocationalDirectorRole,
} from "@wayfinder/supabase/roles";
import { NextRequest } from "next/server";

type AssignmentBody = {
  type?: string;
  counselor_id?: string;
  office_id?: string;
  user_id?: string;
  supervisor_user_id?: string;
  es_user_id?: string;
  client_id?: string;
  id?: string;
  /** Required when replacing existing es_client assignee(s). */
  confirmReplace?: boolean;
};

async function supervisorScopeForSession(
  admin: Awaited<ReturnType<typeof assertPortalMutation>>["admin"],
  role: string,
  userId: string
): Promise<SupervisorScope | null> {
  if (isAdminTierRole(role) || isDirectorRole(role)) {
    return null;
  }
  return loadSupervisorScope(admin, userId);
}

async function assertSupervisedEsTarget(
  admin: Awaited<ReturnType<typeof assertPortalMutation>>["admin"],
  esUserId: string
): Promise<string | null> {
  const { data: profile } = await admin
    .from("profiles")
    .select("role, is_active")
    .eq("id", esUserId)
    .maybeSingle();

  if (!profile) {
    return "That specialist account was not found.";
  }
  if (!isCaseloadAssigneeRole(profile.role as string)) {
    return "Caseload can only be assigned to an Employment Specialist, Transition Specialist, supervisor, or vocational director.";
  }
  if (profile.is_active === false) {
    return "That specialist account is inactive.";
  }
  return null;
}

async function assertEsClientMutationAllowed(
  admin: Awaited<ReturnType<typeof assertPortalMutation>>["admin"],
  role: string,
  scope: SupervisorScope | null,
  esUserId: string,
  clientId: string
): Promise<Response | null> {
  const { data: targetProfile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", esUserId)
    .maybeSingle();
  const targetRole = (targetProfile?.role as string | null) ?? null;
  const gates = caseloadAssigneeMutationGates({
    callerRole: role,
    hasSupervisorScope: Boolean(scope),
    targetRole,
  });

  // Always validate assignee role — admin/director scope=null must not bypass this.
  if (gates.checkAssigneeRole) {
    const esErr = await assertSupervisedEsTarget(admin, esUserId);
    if (esErr) {
      return Response.json({ error: esErr }, { status: 400 });
    }
  }

  if (gates.checkDirectorClientScope) {
    const allowed = await directorCanAccessClient(admin, role, clientId);
    if (!allowed) {
      return Response.json({ error: "Client not found in your director scope." }, { status: 403 });
    }
    return null;
  }

  if (!scope) {
    return null;
  }

  if (gates.checkSupervisorClientScope) {
    if (!(await clientInSupervisorScope(admin, scope, clientId))) {
      return Response.json({ error: "Client not found in your supervisor scope." }, { status: 403 });
    }
  }

  if (
    gates.checkSupervisorTeamLink &&
    !esUserAllowedForSupervisor(scope, esUserId) &&
    !caseloadAssigneeBypassesSupervisorTeamLink(targetRole)
  ) {
    return Response.json(
      { error: "That team member is outside your supervisor scope." },
      { status: 403 }
    );
  }

  return null;
}

async function assertClientNotArchivedForReassignment(
  admin: Awaited<ReturnType<typeof assertPortalMutation>>["admin"],
  clientId: string
): Promise<Response | null> {
  const { data: client } = await admin
    .from("clients")
    .select("archived_at")
    .eq("id", clientId)
    .maybeSingle();
  if (!client) {
    return Response.json({ error: "Client not found." }, { status: 404 });
  }
  if (clientAssignmentLockedByArchive(client.archived_at as string | null)) {
    return Response.json(
      {
        error:
          "Archived clients cannot be reassigned. Restore is not available from assignment tools.",
      },
      { status: 400 }
    );
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const { admin, user, role } = await assertPortalMutation("supervisor");
    const body = (await request.json()) as AssignmentBody;
    const type = body.type?.trim();
    const scope = await supervisorScopeForSession(admin, role, user.id);

    const canManageSupervisorEs =
      isAdminTierRole(role) || isVocationalDirectorRole(role);

    if (type !== "es_client" && !canManageSupervisorEs) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    if (type === "counselor_office") {
      if (!isAdminTierRole(role)) {
        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!body.counselor_id || !body.office_id) {
        return Response.json({ error: "counselor_id and office_id required" }, { status: 400 });
      }
      const { data, error } = await admin
        .from("counselor_office_assignments")
        .insert({ counselor_id: body.counselor_id, office_id: body.office_id })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      await admin
        .from("counselors")
        .update({ office_id: body.office_id })
        .eq("id", body.counselor_id);
      return Response.json({ id: data?.id });
    }

    if (type === "staff_office") {
      if (!isAdminTierRole(role)) {
        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!body.user_id || !body.office_id) {
        return Response.json({ error: "user_id and office_id required" }, { status: 400 });
      }
      const { data, error } = await admin
        .from("staff_office_assignments")
        .insert({ user_id: body.user_id, office_id: body.office_id })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return Response.json({ id: data?.id });
    }

    if (type === "supervisor_es") {
      if (!canManageSupervisorEs) {
        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!body.supervisor_user_id || !body.es_user_id) {
        return Response.json(
          { error: "supervisor_user_id and es_user_id required" },
          { status: 400 }
        );
      }
      const { data, error } = await admin
        .from("supervisor_es_assignments")
        .insert({
          supervisor_user_id: body.supervisor_user_id,
          es_user_id: body.es_user_id,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return Response.json({ id: data?.id });
    }

    if (type === "es_client") {
      if (!body.es_user_id || !body.client_id) {
        return Response.json({ error: "es_user_id and client_id required" }, { status: 400 });
      }

      const archived = await assertClientNotArchivedForReassignment(admin, body.client_id);
      if (archived) return archived;

      const denied = await assertEsClientMutationAllowed(
        admin,
        role,
        scope,
        body.es_user_id,
        body.client_id
      );
      if (denied) {
        return denied;
      }

      const currentAssignees = await loadClientEsAssigneeIds(admin, body.client_id);
      if (
        esClientReassignmentNeedsConfirm({
          currentAssigneeIds: currentAssignees,
          nextEsUserId: body.es_user_id,
        }) &&
        !body.confirmReplace
      ) {
        return Response.json(
          {
            error:
              "This client already has a specialist assignment. Confirm before replacing co-assigned or existing specialists.",
            needsConfirm: true,
          },
          { status: 409 }
        );
      }

      const beforeEsId = currentAssignees[0] ?? null;

      const { error: clearErr } = await admin
        .from("es_client_assignments")
        .delete()
        .eq("client_id", body.client_id);
      if (clearErr) throw new Error(clearErr.message);

      const { data, error } = await admin
        .from("es_client_assignments")
        .insert({ es_user_id: body.es_user_id, client_id: body.client_id })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      await recordEsClientAssignmentEvent(admin, {
        clientId: body.client_id,
        esUserId: body.es_user_id,
        actorUserId: user.id,
        source: "portal_assignments",
      });
      await recordEsAssignmentChangedEvent(admin, {
        clientId: body.client_id,
        beforeEsUserId: beforeEsId,
        afterEsUserId: body.es_user_id,
        actorUserId: user.id,
        source: "portal_assignments",
      });
      await ensureClientDefaultSupervisor(admin, body.client_id);
      const { healReferralPipelineMarkersForClient } = await import(
        "@wayfinder/supabase/referral-intake"
      );
      await healReferralPipelineMarkersForClient(admin, body.client_id).catch(() => undefined);
      return Response.json({ id: data?.id });
    }

    return Response.json({ error: "Unknown assignment type" }, { status: 400 });
  } catch (error) {
    return await jsonPortalError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { admin, user, role } = await assertPortalMutation("supervisor");
    const type = request.nextUrl.searchParams.get("type")?.trim();
    const id = request.nextUrl.searchParams.get("id")?.trim();
    if (!type || !id) {
      return Response.json({ error: "type and id required" }, { status: 400 });
    }

    const scope = await supervisorScopeForSession(admin, role, user.id);
    const canManageSupervisorEs =
      isAdminTierRole(role) || isVocationalDirectorRole(role);

    if (type === "es_client") {
      const { data: link, error: loadErr } = await admin
        .from("es_client_assignments")
        .select("id, es_user_id, client_id")
        .eq("id", id)
        .maybeSingle();

      if (loadErr) throw new Error(loadErr.message);
      if (!link) {
        return Response.json({ error: "Assignment not found" }, { status: 404 });
      }

      const archived = await assertClientNotArchivedForReassignment(
        admin,
        link.client_id as string
      );
      if (archived) return archived;

      const denied = await assertEsClientMutationAllowed(
        admin,
        role,
        scope,
        link.es_user_id as string,
        link.client_id as string
      );
      if (denied) {
        return denied;
      }

      const beforeEsId = (link.es_user_id as string) ?? null;
      const clientId = link.client_id as string;

      const { error } = await admin.from("es_client_assignments").delete().eq("id", id);
      if (error) throw new Error(error.message);

      const { data: remaining } = await admin
        .from("es_client_assignments")
        .select("es_user_id")
        .eq("client_id", clientId)
        .limit(1);
      const afterEsId = (remaining?.[0]?.es_user_id as string | undefined) ?? null;

      await recordEsAssignmentChangedEvent(admin, {
        clientId,
        beforeEsUserId: beforeEsId,
        afterEsUserId: afterEsId,
        actorUserId: user.id,
        source: "portal_assignments",
      });
      return Response.json({ ok: true });
    }

    if (type === "supervisor_es") {
      if (!canManageSupervisorEs) {
        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
      const { error } = await admin.from("supervisor_es_assignments").delete().eq("id", id);
      if (error) throw new Error(error.message);
      return Response.json({ ok: true });
    }

    if (!isAdminTierRole(role)) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    const table =
      type === "counselor_office"
        ? "counselor_office_assignments"
        : type === "staff_office"
          ? "staff_office_assignments"
          : null;

    if (!table) {
      return Response.json({ error: "Unknown assignment type" }, { status: 400 });
    }

    const { error } = await admin.from(table).delete().eq("id", id);
    if (error) throw new Error(error.message);
    return Response.json({ ok: true });
  } catch (error) {
    return await jsonPortalError(error);
  }
}
