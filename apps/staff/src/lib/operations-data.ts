import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { isEsReplyOverdue } from "@wayfinder/supabase/business-hours";
import { MIN_CONTACTS_PER_MONTH } from "@wayfinder/supabase/caseload-triage";
import { sumBillableMinutesFromTimeEntryRows } from "@wayfinder/supabase/client-billable";
import { todayLocalDate } from "@wayfinder/supabase/es-time-tracking";
import { isAdminTierRole, isGvraPartnerRole, isStaffRole, roleDisplayName } from "@wayfinder/supabase/roles";
import { loadClientDisplayNameById } from "@/lib/client-display-names";
import {
  countsTowardTeamOpsCaseload,
  countsTowardThinContactCoaching,
} from "@/lib/client-pipeline-where";
import { formalReportLabel } from "@/lib/formal-report-labels";
import { loadComplianceReportAlerts } from "@/lib/report-alerts-data";
import { loadIjpAttestationSlaRows, type IjpAttestationSlaRow } from "@/lib/ijp-operations-alerts";
import { loadStaffNameById } from "@/lib/staff-names";

export { loadStaffNameById } from "@/lib/staff-names";
export { countsTowardTeamOpsCaseload } from "@/lib/client-pipeline-where";

type Admin = ReturnType<typeof createServiceRoleClient>;

export type ComplianceReportRow = {
  id: string;
  alertType: "missing" | "overdue";
  clientId: string;
  clientName: string;
  esName: string;
  reportingMonth: string;
  dueAt: string | null;
  reportTypeSlug: string;
  reportLabel: string;
};

export type CoachingSlaRow = {
  threadId: string;
  clientLabel: string;
  esName: string;
  lastClientMessageAt: string;
};

export type CoachingThinLogRow = {
  clientId: string;
  clientLabel: string;
  esName: string;
  contactsThisMonth: number;
};

export type EsCapacityRow = {
  esUserId: string;
  esName: string;
  role: string;
  roleLabel: string;
  caseloadCount: number;
  /** Average billable minutes per week over the last 4 weeks (total ÷ 4). */
  billableMinutesAvgPerWeek4Weeks: number;
  /** Billable minutes in the last 7 days. */
  billableMinutesLast7Days: number;
  /** Billable minutes from the first of the current month through today (staff clock TZ). */
  billableMinutesCurrentMonth: number;
};

function monthStartYmd(todayYmd: string): string {
  const [y, m] = todayYmd.split("-");
  return `${y}-${m}-01`;
}

function capacityRoleLabel(role: string): string {
  const labeled = roleDisplayName(role);
  if (role === "supervisor" && labeled === "Regional Supervisor") {
    return "Supervisor";
  }
  return labeled;
}

async function scopedEsUserIds(
  admin: Admin,
  role: string,
  userId: string
): Promise<string[] | null> {
  if (role === "super_admin" || role === "admin" || role === "operations_specialist") return null;
  if (role === "supervisor") {
    const { loadSupervisorScope } = await import("@/lib/supervisor-client-scope");
    const scope = await loadSupervisorScope(admin, userId);
    return [...new Set(scope.esUserIds)];
  }
  return [userId];
}

export type { IjpAttestationSlaRow };

export async function loadIjpAttestationSlaForRole(
  role: string,
  userId: string
): Promise<IjpAttestationSlaRow[]> {
  const admin = createServiceRoleClient();
  return loadIjpAttestationSlaRows(admin, role, userId);
}

export async function loadComplianceCalendar(
  role: string,
  userId: string
): Promise<{ reports: ComplianceReportRow[] }> {
  const admin = createServiceRoleClient();
  const alerts = await loadComplianceReportAlerts(admin, userId, role);
  const esUserIds = [...new Set(alerts.map((a) => a.esUserId))];
  const esName = await loadStaffNameById(admin, esUserIds);

  const reports: ComplianceReportRow[] = alerts.map((a) => ({
    id: a.id,
    alertType: a.alertType,
    clientId: a.clientId,
    clientName: a.clientName,
    esName: esName.get(a.esUserId) ?? "Employment Specialist",
    reportingMonth: a.reportingMonth,
    dueAt: a.dueAt,
    reportTypeSlug: a.reportTypeSlug,
    reportLabel: formalReportLabel(a.reportTypeSlug),
  }));

  return { reports };
}

export async function loadCoachingQueue(
  supervisorUserId: string
): Promise<{ sla: CoachingSlaRow[]; thinLogs: CoachingThinLogRow[] }> {
  const admin = createServiceRoleClient();
  const esIds = await scopedEsUserIds(admin, "supervisor", supervisorUserId);
  if (!esIds?.length) return { sla: [], thinLogs: [] };

  const { data: threads } = await admin
    .from("client_message_threads")
    .select("id, client_id, client_label, current_es_user_id, last_client_message_at, last_es_message_at")
    .in("current_es_user_id", esIds);

  const overdueEsIds = [...new Set((threads ?? []).map((t) => t.current_es_user_id as string))];
  const esNameMap = await loadStaffNameById(admin, [...new Set([...overdueEsIds, ...esIds])]);

  const sla: CoachingSlaRow[] = [];
  for (const t of threads ?? []) {
    const lastClient = t.last_client_message_at as string | null;
    const lastEs = t.last_es_message_at as string | null;
    if (!lastClient || !isEsReplyOverdue(lastClient, lastEs)) continue;
    sla.push({
      threadId: t.id as string,
      clientLabel: (t.client_label as string | null) ?? "Client",
      esName: esNameMap.get(t.current_es_user_id as string) ?? "Employment Specialist",
      lastClientMessageAt: lastClient,
    });
  }

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const monthIso = monthStart.toISOString();

  const thinLogs: CoachingThinLogRow[] = [];
  for (const esUserId of esIds) {
    const { data: links } = await admin
      .from("es_client_assignments")
      .select("client_id")
      .eq("es_user_id", esUserId);
    const clientIds = (links ?? []).map((l) => l.client_id as string);
    if (!clientIds.length) continue;

    const { data: logs } = await admin
      .from("contact_logs")
      .select("client_id")
      .in("client_id", clientIds)
      .gte("created_at", monthIso);

    const countByClient = new Map<string, number>();
    for (const row of logs ?? []) {
      const cid = row.client_id as string;
      countByClient.set(cid, (countByClient.get(cid) ?? 0) + 1);
    }

    const { data: clientRows } = await admin
      .from("clients")
      .select("id, contact_email, archived_at, is_demo, intake_status")
      .in("id", clientIds);

    const thinNames = await loadClientDisplayNameById(admin, clientIds);
    const esName = esNameMap.get(esUserId) ?? "Employment Specialist";
    for (const c of clientRows ?? []) {
      if (
        !countsTowardThinContactCoaching({
          archived_at: c.archived_at as string | null,
          is_demo: c.is_demo as boolean | null,
          intake_status: c.intake_status as string | null,
        })
      ) {
        continue;
      }
      const count = countByClient.get(c.id as string) ?? 0;
      if (count < MIN_CONTACTS_PER_MONTH) {
        thinLogs.push({
          clientId: c.id as string,
          clientLabel: thinNames.get(c.id as string) ?? (c.contact_email as string) ?? "Client",
          esName,
          contactsThisMonth: count,
        });
      }
    }
  }

  return { sla, thinLogs };
}

export async function loadEsCapacityRows(
  role: string,
  userId: string
): Promise<EsCapacityRow[]> {
  const admin = createServiceRoleClient();
  const includeAllStaffRoles = isAdminTierRole(role);

  type TargetStaff = { id: string; role: string };
  let targets: TargetStaff[] = [];

  if (includeAllStaffRoles) {
    // Avoid `.in("role", STAFF_ROLES)` — legacy DBs still use the `user_role` enum, and
    // filtering on a value not yet on the enum (e.g. instructor) fails the whole query.
    const { data: profiles, error } = await admin
      .from("profiles")
      .select("id, role, is_active")
      .neq("is_active", false);
    if (error) {
      throw new Error(`Could not load staff for capacity view: ${error.message}`);
    }
    targets = (profiles ?? [])
      .filter(
        (p) => isStaffRole(String(p.role ?? "")) && !isGvraPartnerRole(String(p.role ?? ""))
      )
      .map((p) => ({ id: p.id as string, role: String(p.role) }));
  } else {
    const esIds = await scopedEsUserIds(admin, role, userId);
    const ids =
      esIds ??
      (
        await admin.from("profiles").select("id").eq("role", "es").neq("is_active", false)
      ).data?.map((r) => r.id as string) ??
      [];
    targets = ids.map((id) => ({ id, role: "es" }));
  }

  if (!targets.length) return [];

  const now = new Date();
  const fourWeeksAgo = new Date(now);
  fourWeeksAgo.setDate(fourWeeksAgo.getDate() - 28);
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const since4Weeks = fourWeeksAgo.toISOString().slice(0, 10);
  const since7Days = sevenDaysAgo.toISOString().slice(0, 10);
  const todayYmd = todayLocalDate();
  const monthStartYmdValue = monthStartYmd(todayYmd);
  const entriesSince = [since4Weeks, monthStartYmdValue].sort()[0]!;

  const targetIds = targets.map((t) => t.id);
  const esNameById = await loadStaffNameById(admin, targetIds);

  const caseloadByUser = new Map<string, number>();
  const { data: assignmentRows } = await admin
    .from("es_client_assignments")
    .select("es_user_id, clients ( archived_at, is_demo, intake_status )")
    .in("es_user_id", targetIds);
  for (const row of assignmentRows ?? []) {
    const clientRel = row.clients as
      | { archived_at?: string | null; is_demo?: boolean | null; intake_status?: string | null }
      | { archived_at?: string | null; is_demo?: boolean | null; intake_status?: string | null }[]
      | null;
    const client = Array.isArray(clientRel) ? clientRel[0] ?? null : clientRel;
    if (!client || !countsTowardTeamOpsCaseload(client)) continue;
    const id = row.es_user_id as string;
    caseloadByUser.set(id, (caseloadByUser.get(id) ?? 0) + 1);
  }

  const minutes4ByUser = new Map<string, number>();
  const minutes7ByUser = new Map<string, number>();
  const minutesMonthByUser = new Map<string, number>();
  const { data: entries } = await admin
    .from("es_time_entries")
    .select(
      "es_user_id, duration_minutes, service_date, flags, service_activity_types ( code, counts_toward_client_billable )"
    )
    .in("es_user_id", targetIds)
    .gte("service_date", entriesSince)
    .neq("status", "rejected");

  for (const e of entries ?? []) {
    const id = e.es_user_id as string;
    const mins = sumBillableMinutesFromTimeEntryRows([
      {
        duration_minutes: Number(e.duration_minutes) || 0,
        flags: (e.flags as Record<string, boolean>) ?? {},
        service_activity_types: e.service_activity_types as
          | { code: string; counts_toward_client_billable?: boolean }
          | { code: string; counts_toward_client_billable?: boolean }[]
          | null,
      },
    ]);
    const serviceDate = e.service_date as string;
    if (serviceDate >= since4Weeks) {
      minutes4ByUser.set(id, (minutes4ByUser.get(id) ?? 0) + mins);
    }
    if (serviceDate >= since7Days) {
      minutes7ByUser.set(id, (minutes7ByUser.get(id) ?? 0) + mins);
    }
    if (serviceDate >= monthStartYmdValue && serviceDate <= todayYmd) {
      minutesMonthByUser.set(id, (minutesMonthByUser.get(id) ?? 0) + mins);
    }
  }

  const rows: EsCapacityRow[] = targets.map((person) => {
    const minutesLast4Weeks = minutes4ByUser.get(person.id) ?? 0;
    return {
      esUserId: person.id,
      esName: esNameById.get(person.id) ?? capacityRoleLabel(person.role),
      role: person.role,
      roleLabel: capacityRoleLabel(person.role),
      caseloadCount: caseloadByUser.get(person.id) ?? 0,
      billableMinutesAvgPerWeek4Weeks: Math.round(minutesLast4Weeks / 4),
      billableMinutesLast7Days: minutes7ByUser.get(person.id) ?? 0,
      billableMinutesCurrentMonth: minutesMonthByUser.get(person.id) ?? 0,
    };
  });

  return rows.sort((a, b) => {
    if (b.caseloadCount !== a.caseloadCount) return b.caseloadCount - a.caseloadCount;
    const roleCmp = a.roleLabel.localeCompare(b.roleLabel, undefined, { sensitivity: "base" });
    if (roleCmp !== 0) return roleCmp;
    return a.esName.localeCompare(b.esName, undefined, { sensitivity: "base" });
  });
}

export type SupervisorWeekPack = {
  messageSla: number;
  thinContacts: number;
  reportGaps: number;
};

/** Compact counts for supervisor portal home (“This week”). */
export async function loadSupervisorWeekPack(
  userId: string,
  role: string
): Promise<SupervisorWeekPack> {
  const coachingRole = role === "supervisor" ? "supervisor" : role;
  const [coaching, compliance] = await Promise.all([
    coachingRole === "supervisor"
      ? loadCoachingQueue(userId)
      : Promise.resolve({ sla: [] as CoachingSlaRow[], thinLogs: [] as CoachingThinLogRow[] }),
    loadComplianceCalendar(role, userId),
  ]);

  return {
    messageSla: coaching.sla.length,
    thinContacts: coaching.thinLogs.length,
    reportGaps: compliance.reports.length,
  };
}
