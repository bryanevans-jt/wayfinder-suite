import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CASELOAD_ASSIGNEE_ROLES,
  caseloadAssigneePickerLabel,
  isCaseloadAssigneeRole,
  type CaseloadAssigneeRole,
} from "./caseload-assignee";
import {
  ensureClientDefaultSupervisor,
  resolveClientSupervisorFromCandidates,
  resolveDefaultClientSupervisorUserId,
} from "./default-client-supervisor";
import { recordEsAssignmentChangedEvent } from "./es-assignment-audit";
import { recordEsClientAssignmentEvent } from "./es-client-assignment-events";

export type FieldSpecialistOptionGroup = "office_es" | "office_ts" | "other";

export type FieldSpecialistOption = {
  userId: string;
  fullName: string;
  role: CaseloadAssigneeRole;
  group: FieldSpecialistOptionGroup;
};

function displayName(fullName: string | null | undefined, email: string | null | undefined): string {
  const name = (fullName ?? "").trim();
  if (name) return name;
  return (email ?? "").trim() || "Staff";
}

function roleSortRank(role: string): number {
  if (role === "es") return 0;
  if (role === "transition_specialist") return 1;
  if (role === "supervisor") return 2;
  return 3;
}

/** Staff pickers for Referral Queue: office ES, office TS, then all other field specialists + supervisors. */
export async function loadReferralFieldSpecialistOptions(
  admin: SupabaseClient,
  officeId: string | null | undefined
): Promise<FieldSpecialistOption[]> {
  const { data: profiles, error } = await admin
    .from("profiles")
    .select("id, full_name, role, is_active")
    .in("role", [...CASELOAD_ASSIGNEE_ROLES])
    .eq("is_active", true);

  if (error) {
    console.error("loadReferralFieldSpecialistOptions profiles:", error.message);
    return [];
  }

  const officeStaff = new Set<string>();
  const normalizedOffice = (officeId ?? "").trim();
  if (normalizedOffice) {
    const { data: links } = await admin
      .from("staff_office_assignments")
      .select("user_id")
      .eq("office_id", normalizedOffice);
    for (const row of links ?? []) {
      officeStaff.add(row.user_id as string);
    }
  }

  const options: FieldSpecialistOption[] = [];

  for (const row of profiles ?? []) {
    const role = String(row.role ?? "").toLowerCase();
    if (!isCaseloadAssigneeRole(role)) continue;

    const userId = row.id as string;
    const inOffice = officeStaff.has(userId);
    let group: FieldSpecialistOptionGroup = "other";
    if (inOffice && role === "es") group = "office_es";
    else if (inOffice && role === "transition_specialist") group = "office_ts";

    const fullName = displayName(row.full_name as string | null, null);
    options.push({
      userId,
      fullName:
        role === "vocational_director"
          ? caseloadAssigneePickerLabel(fullName, role)
          : fullName,
      role: role as FieldSpecialistOption["role"],
      group,
    });
  }

  options.sort((a, b) => {
    const groupOrder: Record<FieldSpecialistOptionGroup, number> = {
      office_es: 0,
      office_ts: 1,
      other: 2,
    };
    const g = groupOrder[a.group] - groupOrder[b.group];
    if (g !== 0) return g;
    const r = roleSortRank(a.role) - roleSortRank(b.role);
    if (r !== 0) return r;
    return a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" });
  });

  return options;
}

export async function loadDirectReferralAssignEnabled(admin: SupabaseClient): Promise<boolean> {
  const { data, error } = await admin
    .from("admin_config")
    .select("direct_referral_assign_enabled")
    .limit(1)
    .maybeSingle();
  if (error?.message.includes("direct_referral_assign")) {
    return false;
  }
  return data?.direct_referral_assign_enabled === true;
}

/**
 * Resolve a supervisor for display / fallback when clients.supervisor_user_id is empty.
 * Accepts linked users with role supervisor or vocational_director (office-preferred),
 * then falls back to the active vocational director by role.
 */
export async function resolveSupervisorUserIdForFieldSpecialist(
  admin: SupabaseClient,
  fieldSpecialistUserId: string,
  clientOfficeId?: string | null
): Promise<string | null> {
  const { data: links } = await admin
    .from("supervisor_es_assignments")
    .select("supervisor_user_id")
    .eq("es_user_id", fieldSpecialistUserId);

  const supervisorIds = [
    ...new Set((links ?? []).map((r) => r.supervisor_user_id as string).filter(Boolean)),
  ];

  const linkedProfiles =
    supervisorIds.length === 0
      ? []
      : (
          (
            await admin
              .from("profiles")
              .select("id, role, is_active")
              .in("id", supervisorIds)
          ).data ?? []
        ).map((p) => ({
          id: p.id as string,
          role: p.role as string | null,
          is_active: p.is_active as boolean | null | undefined,
        }));

  let preferredUserIds: string[] = [];
  const officeId = (clientOfficeId ?? "").trim();
  if (officeId && linkedProfiles.length > 0) {
    const { data: officeLinks } = await admin
      .from("staff_office_assignments")
      .select("user_id")
      .eq("office_id", officeId)
      .in(
        "user_id",
        linkedProfiles.map((p) => p.id)
      );
    preferredUserIds = (officeLinks ?? []).map((r) => r.user_id as string);
  }

  const defaultVocationalDirectorId = await resolveDefaultClientSupervisorUserId(admin);
  return resolveClientSupervisorFromCandidates({
    linkedProfiles,
    preferredUserIds,
    defaultVocationalDirectorId,
  });
}

export function fieldSpecialistRoleLabel(role: string | null | undefined): "ES" | "TS" {
  return role === "transition_specialist" ? "TS" : "ES";
}

export async function assignReferralFieldSpecialist(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    fieldSpecialistUserId: string;
    actorUserId: string;
  }
): Promise<{ ok: true } | { error: string }> {
  const specialistId = opts.fieldSpecialistUserId.trim();
  if (!specialistId) {
    return { error: "Select an Employment or Transition Specialist." };
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("id, role, is_active, full_name")
    .eq("id", specialistId)
    .maybeSingle();

  if (!profile?.is_active) {
    return { error: "Field specialist not found." };
  }

  const role = String(profile.role ?? "").toLowerCase();
  if (!isCaseloadAssigneeRole(role)) {
    return { error: "Caseload can only be assigned to an ES, TS, supervisor, or vocational director." };
  }

  const { data: client } = await admin
    .from("clients")
    .select("id")
    .eq("id", opts.clientId)
    .maybeSingle();
  if (!client) return { error: "Client not found" };

  const { data: beforeRow } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", opts.clientId)
    .limit(1)
    .maybeSingle();
  const beforeEsId = (beforeRow?.es_user_id as string | undefined) ?? null;

  const { error: clearErr } = await admin
    .from("es_client_assignments")
    .delete()
    .eq("client_id", opts.clientId);
  if (clearErr) return { error: clearErr.message };

  const { error: assignErr } = await admin.from("es_client_assignments").insert({
    es_user_id: specialistId,
    client_id: opts.clientId,
  });
  if (assignErr) return { error: assignErr.message };

  await recordEsClientAssignmentEvent(admin, {
    clientId: opts.clientId,
    esUserId: specialistId,
    actorUserId: opts.actorUserId,
    source: "referral_field_specialist",
  });
  await recordEsAssignmentChangedEvent(admin, {
    clientId: opts.clientId,
    beforeEsUserId: beforeEsId,
    afterEsUserId: specialistId,
    actorUserId: opts.actorUserId,
    source: "referral_field_specialist",
  });

  await admin
    .from("client_message_threads")
    .update({ current_es_user_id: specialistId })
    .eq("client_id", opts.clientId);

  // Default to the active vocational director when unset; never overwrite.
  const supervisorId = await ensureClientDefaultSupervisor(admin, opts.clientId);

  await admin.from("client_intake_events").insert({
    client_id: opts.clientId,
    actor_user_id: opts.actorUserId,
    event_type: "referral_specialist_assigned",
    to_value: specialistId,
    metadata: { supervisorUserId: supervisorId },
  });

  const { healReferralPipelineMarkersForClient } = await import("./referral-intake");
  await healReferralPipelineMarkersForClient(admin, opts.clientId).catch(() => undefined);

  return { ok: true };
}
