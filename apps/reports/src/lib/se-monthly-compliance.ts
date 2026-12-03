import type { SupabaseClient } from "@supabase/supabase-js";
import { clientDisplayName } from "@wayfinder/branding";
import { isRemovedFromEsCaseload } from "@wayfinder/supabase/client-archive";
import { loadArchivedClientIdsOwingMonthlyReports } from "@wayfinder/supabase/archived-caseload-visibility";
import {
  GVRA_DEADLINE_DAY,
  GVRA_DEADLINE_HOUR,
  GVRA_DEADLINE_MINUTE,
  OVERDUE_ALERT_DAY,
  OVERDUE_ALERT_HOUR,
  OVERDUE_ALERT_MINUTE,
  SUPPORTED_EMPLOYMENT_STAGES,
} from "./constants";

export type SeMonthlyCandidate = {
  clientId: string;
  clientName: string;
  esUserId: string;
  esName: string;
  stageTitle: string;
};

export type ReportingPeriod = {
  reportingMonth: string;
  priorReportingMonth: string;
  dueAt: Date;
};

const REPORT_TYPE_SLUG = "seMonthly";

/** Convert a wall-clock time in America/New_York to UTC. */
function easternLocalToUtc(
  year: number,
  month1: number,
  day: number,
  hour: number,
  minute: number
): Date {
  const target = `${year}-${String(month1).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`;
  let utcGuess = Date.UTC(year, month1 - 1, day, hour + 5, minute);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  for (let i = 0; i < 4; i++) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(utcGuess)).map((p) => [p.type, p.value])
    );
    const observed = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
    if (observed === `${target}:00`) {
      return new Date(utcGuess);
    }
    const [ty, tm, td, th, tmin] = [
      Number(parts.year),
      Number(parts.month),
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    ];
    const observedUtc = Date.UTC(ty, tm - 1, td, th, tmin);
    const desiredUtc = Date.UTC(year, month1 - 1, day, hour, minute);
    utcGuess += desiredUtc - observedUtc;
  }

  return new Date(utcGuess);
}

function dueMonthParts(reportingMonth: string): { dueYear: number; dueMonth: number } {
  const [y, m] = reportingMonth.split("-").map(Number);
  let dueYear = y;
  let dueMonth = m + 1;
  if (dueMonth > 12) {
    dueMonth = 1;
    dueYear += 1;
  }
  return { dueYear, dueMonth };
}

export function gvraDueAtForReportingMonth(reportingMonth: string): Date {
  const { dueYear, dueMonth } = dueMonthParts(reportingMonth);
  return easternLocalToUtc(dueYear, dueMonth, GVRA_DEADLINE_DAY, GVRA_DEADLINE_HOUR, GVRA_DEADLINE_MINUTE);
}

/** When the Overdue Reports cron may create alerts (before the official GVRA due stamp). */
export function overdueAlertAtForReportingMonth(reportingMonth: string): Date {
  const { dueYear, dueMonth } = dueMonthParts(reportingMonth);
  return easternLocalToUtc(
    dueYear,
    dueMonth,
    OVERDUE_ALERT_DAY,
    OVERDUE_ALERT_HOUR,
    OVERDUE_ALERT_MINUTE
  );
}

export function getReportingPeriod(now = new Date()): ReportingPeriod {
  const thisMonth = now.getMonth();
  const thisYear = now.getFullYear();
  const prevMonth = thisMonth === 0 ? 11 : thisMonth - 1;
  const prevYear = thisMonth === 0 ? thisYear - 1 : thisYear;
  const reportingMonth = `${prevYear}-${String(prevMonth + 1).padStart(2, "0")}`;

  const priorPrevMonth = prevMonth === 0 ? 11 : prevMonth - 1;
  const priorPrevYear = prevMonth === 0 ? prevYear - 1 : prevYear;
  const priorReportingMonth = `${priorPrevYear}-${String(priorPrevMonth + 1).padStart(2, "0")}`;

  return {
    reportingMonth,
    priorReportingMonth,
    dueAt: gvraDueAtForReportingMonth(reportingMonth),
  };
}

async function loadSubmittedClientIds(
  admin: SupabaseClient,
  reportingMonth: string
): Promise<Set<string>> {
  const submitted = new Set<string>();

  const { data: formal } = await admin
    .from("formal_report_submissions")
    .select("wayfinder_client_id")
    .eq("report_type_slug", REPORT_TYPE_SLUG)
    .eq("reporting_month", reportingMonth)
    .not("wayfinder_client_id", "is", null);

  for (const row of formal ?? []) {
    submitted.add(row.wayfinder_client_id as string);
  }

  const { data: legacy } = await admin
    .from("monthly_se_reports")
    .select("wayfinder_client_id")
    .eq("last_submitted_month", reportingMonth)
    .not("wayfinder_client_id", "is", null);

  for (const row of legacy ?? []) {
    submitted.add(row.wayfinder_client_id as string);
  }

  return submitted;
}

type SeCandidateClientRow = {
  id: string;
  full_name: string | null;
  user_id: string | null;
  profile_id: string | null;
  contact_email: string | null;
  current_stage_id: string | null;
  archived_at?: string | null;
  current_service_id?: string | null;
};

async function hydrateSeMonthlyCandidates(
  admin: SupabaseClient,
  clients: SeCandidateClientRow[],
  stageById: Map<string, string>,
  opts?: { requireKnownStage?: boolean; fallbackStageTitle?: string }
): Promise<SeMonthlyCandidate[]> {
  if (clients.length === 0) return [];

  const requireKnownStage = opts?.requireKnownStage !== false;
  const clientIds = clients.map((c) => c.id);
  const { data: assignments } = await admin
    .from("es_client_assignments")
    .select("client_id, es_user_id")
    .in("client_id", clientIds);

  const esByClient = new Map<string, string>();
  for (const link of assignments ?? []) {
    const clientId = link.client_id as string;
    if (!esByClient.has(clientId)) {
      esByClient.set(clientId, link.es_user_id as string);
    }
  }

  const profileIds = [
    ...new Set(
      clients
        .flatMap((c) => [c.user_id, c.profile_id])
        .filter((v): v is string => typeof v === "string" && v.length > 0)
    ),
  ];
  const esUserIds = [...new Set(esByClient.values())];

  const [{ data: clientProfiles }, { data: esProfiles }] = await Promise.all([
    profileIds.length
      ? admin.from("profiles").select("id, full_name").in("id", profileIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    esUserIds.length
      ? admin.from("profiles").select("id, full_name").in("id", esUserIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
  ]);

  const profileNameById = new Map((clientProfiles ?? []).map((p) => [p.id, p.full_name]));
  const esNameById = new Map((esProfiles ?? []).map((p) => [p.id, p.full_name ?? "Unknown ES"]));

  const results: SeMonthlyCandidate[] = [];
  for (const client of clients) {
    const clientId = client.id;
    const esUserId = esByClient.get(clientId);
    if (!esUserId) continue;

    const stageTitle = client.current_stage_id
      ? stageById.get(client.current_stage_id)
      : undefined;
    const resolvedStage = stageTitle ?? opts?.fallbackStageTitle;
    if (!resolvedStage) continue;
    if (requireKnownStage && !stageTitle) continue;

    const authId = (client.user_id ?? client.profile_id) as string | null;
    const rosterName =
      typeof client.full_name === "string" ? client.full_name.trim() : "";
    const profileName = authId ? (profileNameById.get(authId) ?? null) : null;
    results.push({
      clientId,
      clientName: clientDisplayName({
        full_name: rosterName || profileName,
        contact_email: client.contact_email,
        id: clientId,
      }),
      esUserId,
      esName: esNameById.get(esUserId) ?? "Unknown ES",
      stageTitle: resolvedStage,
    });
  }

  return results;
}

export async function loadSeMonthlyCandidates(admin: SupabaseClient): Promise<SeMonthlyCandidate[]> {
  const { data: gaOffices } = await admin.from("offices").select("id").eq("state", "GA");
  const officeIds = (gaOffices ?? []).map((o) => o.id as string);
  if (officeIds.length === 0) return [];

  const { data: tseServices } = await admin
    .from("services")
    .select("id")
    .ilike("name", "Traditional Supported Employment%");
  const tseServiceIds = (tseServices ?? []).map((s) => s.id as string);
  if (tseServiceIds.length === 0) return [];

  const { data: milestones } = await admin
    .from("service_milestones")
    .select("id, title")
    .in("title", [...SUPPORTED_EMPLOYMENT_STAGES]);

  const stageIds = (milestones ?? []).map((m) => m.id as string);
  const stageById = new Map((milestones ?? []).map((m) => [m.id as string, m.title as string]));
  if (stageIds.length === 0) return [];

  const { data: clients } = await admin
    .from("clients")
    .select("id, full_name, user_id, profile_id, contact_email, current_stage_id")
    .in("office_id", officeIds)
    .in("current_service_id", tseServiceIds)
    .in("current_stage_id", stageIds)
    .is("archived_at", null);

  return hydrateSeMonthlyCandidates(admin, (clients ?? []) as SeCandidateClientRow[], stageById);
}

/**
 * Archived TSE clients that still owe an SE Monthly for the given reporting month
 * (service or GVRA allowance that month, no formal/legacy submission yet).
 */
export async function loadArchivedSeMonthlyOwingCandidates(
  admin: SupabaseClient,
  reportingMonth: string
): Promise<SeMonthlyCandidate[]> {
  const { data: gaOffices } = await admin.from("offices").select("id").eq("state", "GA");
  const officeIds = (gaOffices ?? []).map((o) => o.id as string);
  if (officeIds.length === 0) return [];

  const { data: tseServices } = await admin
    .from("services")
    .select("id, name")
    .ilike("name", "Traditional Supported Employment%");
  const tseServiceIds = (tseServices ?? []).map((s) => s.id as string);
  if (tseServiceIds.length === 0) return [];

  const serviceNameById = new Map(
    (tseServices ?? []).map((s) => [s.id as string, s.name as string])
  );

  const { data: milestones } = await admin.from("service_milestones").select("id, title");
  const stageById = new Map((milestones ?? []).map((m) => [m.id as string, m.title as string]));

  const { data: archivedClients } = await admin
    .from("clients")
    .select(
      "id, full_name, user_id, profile_id, contact_email, current_stage_id, current_service_id, archived_at"
    )
    .in("office_id", officeIds)
    .in("current_service_id", tseServiceIds)
    .not("archived_at", "is", null);

  const archivedRows = ((archivedClients ?? []) as SeCandidateClientRow[]).filter((c) =>
    isRemovedFromEsCaseload(c.archived_at)
  );
  if (archivedRows.length === 0) return [];

  const owingIds = await loadArchivedClientIdsOwingMonthlyReports(
    admin,
    archivedRows,
    serviceNameById,
    new Date(),
    [reportingMonth]
  );
  if (owingIds.size === 0) return [];

  const owingClients = archivedRows.filter((c) => owingIds.has(c.id));
  return hydrateSeMonthlyCandidates(admin, owingClients, stageById, {
    requireKnownStage: false,
    fallbackStageTitle: "Archived",
  });
}

export async function computeSeMonthlyNonCompliant(
  admin: SupabaseClient,
  alertType: "missing" | "overdue",
  now = new Date()
): Promise<{ candidates: SeMonthlyCandidate[]; period: ReportingPeriod }> {
  const period = getReportingPeriod(now);
  const [allCandidates, archivedOwing] = await Promise.all([
    loadSeMonthlyCandidates(admin),
    loadArchivedSeMonthlyOwingCandidates(admin, period.reportingMonth),
  ]);
  const submittedCurrent = await loadSubmittedClientIds(admin, period.reportingMonth);
  const submittedPrior = await loadSubmittedClientIds(admin, period.priorReportingMonth);

  const activeCandidates = allCandidates.filter(
    (c) => !submittedCurrent.has(c.clientId) && submittedPrior.has(c.clientId)
  );

  const seen = new Set(activeCandidates.map((c) => c.clientId));
  const candidates = [...activeCandidates];
  for (const row of archivedOwing) {
    if (seen.has(row.clientId)) continue;
    if (submittedCurrent.has(row.clientId)) continue;
    candidates.push(row);
    seen.add(row.clientId);
  }

  if (alertType === "overdue" && now < overdueAlertAtForReportingMonth(period.reportingMonth)) {
    return { candidates: [], period };
  }

  return { candidates, period };
}

export { REPORT_TYPE_SLUG };
