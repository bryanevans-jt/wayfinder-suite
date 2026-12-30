import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { ensureClientDefaultSupervisor } from "@wayfinder/supabase/default-client-supervisor";
import { recordEsAssignmentChangedEvent } from "@wayfinder/supabase/es-assignment-audit";
import { recordEsClientAssignmentEvent } from "@wayfinder/supabase/es-client-assignment-events";
import { getAppSession, assertNotPreviewMutation } from "@wayfinder/supabase/preview-server";
import { isCaseloadAssigneeRole } from "@wayfinder/supabase/caseload-assignee";
import { canAssignClientEs, isDirectorRole } from "@wayfinder/supabase/roles";
import {
  clientAssignmentLockedByArchive,
  directorCanAccessClient,
  esClientReassignmentNeedsConfirm,
  loadClientEsAssigneeIds,
} from "@/lib/director-client-access";
import { NextResponse } from "next/server";

/**
 * Hospitality (and admin/supervisor/directors) can set or clear the Employment Specialist
 * on a client via es_client_assignments.
 */
export async function PATCH(request: Request) {
  const session = await getAppSession();
  if (!session || !canAssignClientEs(session.effectiveRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await assertNotPreviewMutation();
  } catch {
    return NextResponse.json({ error: "Exit preview to make changes." }, { status: 403 });
  }

  const body = (await request.json()) as {
    clientId?: string;
    esUserId?: string | null;
    confirmReplace?: boolean;
  };
  const clientId = body.clientId?.trim();
  if (!clientId) {
    return NextResponse.json({ error: "clientId is required" }, { status: 400 });
  }

  const esUserId = body.esUserId === undefined ? undefined : (body.esUserId ?? "").trim() || null;

  const admin = createServiceRoleClient();

  const { data: client, error: clientErr } = await admin
    .from("clients")
    .select("id, archived_at")
    .eq("id", clientId)
    .maybeSingle();
  if (clientErr || !client) {
    return NextResponse.json({ error: "Client not found" }, { status: 404 });
  }

  if (clientAssignmentLockedByArchive(client.archived_at as string | null)) {
    return NextResponse.json(
      {
        error:
          "Archived clients cannot be reassigned. Restore is not available from assignment tools.",
      },
      { status: 400 }
    );
  }

  if (isDirectorRole(session.effectiveRole)) {
    const allowed = await directorCanAccessClient(admin, session.effectiveRole, clientId);
    if (!allowed) {
      return NextResponse.json({ error: "Client not found in your director scope." }, { status: 403 });
    }
  }

  if (esUserId) {
    const { data: profile } = await admin
      .from("profiles")
      .select("id, role, is_active")
      .eq("id", esUserId)
      .maybeSingle();
    if (!profile?.is_active) {
      return NextResponse.json(
        { error: "That Employment Specialist account was not found." },
        { status: 400 }
      );
    }
    const role = String(profile.role ?? "").toLowerCase();
    if (!isCaseloadAssigneeRole(role)) {
      return NextResponse.json(
        {
          error:
            "Caseload can only be assigned to an Employment Specialist, Transition Specialist, supervisor, or vocational director.",
        },
        { status: 400 }
      );
    }
  }

  const currentAssigneeIds = await loadClientEsAssigneeIds(admin, clientId);
  const currentEsId = currentAssigneeIds[0] ?? null;

  if (esUserId === undefined || (esUserId === currentEsId && currentAssigneeIds.length <= 1)) {
    return NextResponse.json({ ok: true, unchanged: true });
  }

  if (
    esClientReassignmentNeedsConfirm({
      currentAssigneeIds,
      nextEsUserId: esUserId ?? null,
    }) &&
    !body.confirmReplace
  ) {
    return NextResponse.json(
      {
        error:
          "This client already has a specialist assignment. Confirm before replacing co-assigned or existing specialists.",
        needsConfirm: true,
      },
      { status: 409 }
    );
  }

  const { error: clearErr } = await admin
    .from("es_client_assignments")
    .delete()
    .eq("client_id", clientId);
  if (clearErr) {
    return NextResponse.json({ error: clearErr.message }, { status: 500 });
  }

  if (esUserId) {
    const { error: assignErr } = await admin.from("es_client_assignments").insert({
      es_user_id: esUserId,
      client_id: clientId,
    });
    if (assignErr) {
      return NextResponse.json({ error: assignErr.message }, { status: 500 });
    }
    await recordEsClientAssignmentEvent(admin, {
      clientId,
      esUserId,
      actorUserId: session.effectiveUserId,
      source: "hospitality_client_es",
    });
    await ensureClientDefaultSupervisor(admin, clientId);
  }

  await recordEsAssignmentChangedEvent(admin, {
    clientId,
    beforeEsUserId: currentEsId,
    afterEsUserId: esUserId ?? null,
    actorUserId: session.effectiveUserId,
    source: "hospitality_client_es",
  });

  // Keep message routing in sync when a thread already exists.
  await admin
    .from("client_message_threads")
    .update({ current_es_user_id: esUserId })
    .eq("client_id", clientId);

  return NextResponse.json({ ok: true });
}
