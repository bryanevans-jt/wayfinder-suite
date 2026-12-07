import type { SupabaseClient } from "@supabase/supabase-js";
import { loadActivityTypeByCode } from "./es-time-tracking";
import { isStaffRole } from "./roles";
import { isMissingSchemaError } from "./schema-fallback";
import { isArchivedClient } from "./client-archive";
import {
  entryCountsTowardClientBillableWithActivity,
  isGvraMonthlyAllowanceEntry,
  type ClientBillableEntry,
} from "./client-billable";
import {
  lastAssigneeInCalendarMonth,
  type AssignmentEventRow,
} from "./es-client-assignment-events";
import {
  clientAuthorizationEndedForAllowanceGrant,
  type ClientAuthorizationPeriod,
} from "./client-authorization-lock";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "./staff-time-clock-shared";

const GVRA_ALLOWANCE_ACTIVITY_CODE = "JT-CSE-051";
const ALLOWANCE_MINUTES = 120;

const GVRA_MONTHLY_SERVICE_NAMES = new Set([
  "Individual Job Placement",
  "Individual Job Placement (GA)",
  "Traditional Supported Employment",
  "Traditional Supported Employment (GA)",
]);

/** GVRA monthly allowance may only credit staff-role assignees. */
export function assigneeIsEligibleForGvraAllowance(
  role: string | null | undefined
): boolean {
  return isStaffRole(role);
}

/** Active path: archived_at is unset (matches historical grant query). */
export function isActiveForGvraAllowance(
  archivedAt: string | null | undefined
): boolean {
  return archivedAt == null || archivedAt.length === 0;
}

/**
 * Archived path: effectively archived at grant time (archived_at <= grantTime).
 * Pending-archive rows (future archived_at) stay on neither path, matching prior behavior.
 */
export function isArchivedForGvraAllowance(
  archivedAt: string | null | undefined,
  grantTime: Date
): boolean {
  return isArchivedClient(archivedAt, grantTime.getTime());
}

/** Non-rejected, non-allowance billable service in the month. */
export function entryIsNonAllowanceBillableService(
  entry: ClientBillableEntry & { status?: string | null },
  activity:
    | { code?: string | null; counts_toward_client_billable?: boolean | null }
    | null
    | undefined
): boolean {
  if ((entry.status ?? "").toLowerCase() === "rejected") return false;
  if (isGvraMonthlyAllowanceEntry(entry)) return false;
  return entryCountsTowardClientBillableWithActivity(entry, activity);
}

/**
 * Eligibility gate after demo / discarded filters:
 * (a) active clients always qualify;
 * (b) archived clients qualify only with billable non-allowance service that month.
 */
export function clientQualifiesForGvraMonthlyAllowance(opts: {
  archivedAt: string | null | undefined;
  isDemo?: boolean | null;
  intakeStatus?: string | null;
  hasNonAllowanceBillableServiceInMonth: boolean;
  grantTime: Date;
}): boolean {
  if (opts.isDemo === true) return false;
  if ((opts.intakeStatus ?? "").trim().toLowerCase() === "discarded") return false;
  if (isActiveForGvraAllowance(opts.archivedAt)) return true;
  if (isArchivedForGvraAllowance(opts.archivedAt, opts.grantTime)) {
    return opts.hasNonAllowanceBillableServiceInMonth;
  }
  return false;
}

/**
 * Prefer the current caseload assignee (same as historical grants).
 * If none, use the last assignment event on/before month end that covered the month.
 */
export function pickGvraAllowanceAssigneeUserId(opts: {
  currentAssigneeUserId: string | null | undefined;
  assignmentEvents: AssignmentEventRow[];
  monthKey: string;
}): string | null {
  const current = (opts.currentAssigneeUserId ?? "").trim();
  if (current) return current;
  return lastAssigneeInCalendarMonth(opts.assignmentEvents, opts.monthKey);
}

function monthStartYmdFromDate(d: Date): string {
  const ymd = localDateStringInTz(d, STAFF_CLOCK_TIMEZONE);
  const [y, m] = ymd.split("-");
  return `${y}-${m}-01`;
}

function lastDayOfMonthYmd(monthStart: string): string {
  const [y, m] = monthStart.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0, 12, 0, 0));
  return `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, "0")}-${String(last.getUTCDate()).padStart(2, "0")}`;
}

function monthKeyFromMonthStart(monthStart: string): string {
  return monthStart.slice(0, 7);
}

export type GvraEligibleClient = {
  id: string;
  es_user_id: string;
};

export type GvraSkippedNonStaffClient = {
  clientId: string;
  assigneeUserId: string;
  assigneeRole: string | null;
};

export type GvraSkippedNoAssigneeClient = {
  clientId: string;
  reason: "no_assignee";
};

async function loadAuthorizationPeriodsForClient(
  admin: SupabaseClient,
  clientId: string,
  fallbackEndDate: string | null,
  fallbackStartDate: string | null
): Promise<ClientAuthorizationPeriod[]> {
  const { data, error } = await admin
    .from("client_authorizations")
    .select("start_date, end_date")
    .eq("client_id", clientId);
  if (error) {
    if (isMissingSchemaError(error.message)) {
      if (!fallbackEndDate) return [];
      return [{ startDate: fallbackStartDate ?? "2000-01-01", endDate: fallbackEndDate }];
    }
    console.error("gvra allowance auth periods:", error.message);
    return [];
  }
  if (!data?.length) {
    if (!fallbackEndDate) return [];
    return [{ startDate: fallbackStartDate ?? "2000-01-01", endDate: fallbackEndDate }];
  }
  return data.map((row) => ({
    startDate: (row.start_date as string).slice(0, 10),
    endDate: row.end_date ? (row.end_date as string).slice(0, 10) : null,
  }));
}

async function loadCurrentAssigneeUserId(
  admin: SupabaseClient,
  clientId: string
): Promise<string | null> {
  const { data: assignment } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (assignment?.es_user_id as string | null) ?? null;
}

async function loadAssignmentEventsForClient(
  admin: SupabaseClient,
  clientId: string,
  monthEndIso: string
): Promise<AssignmentEventRow[]> {
  const { data } = await admin
    .from("es_client_assignment_events")
    .select("client_id, es_user_id, effective_at")
    .eq("client_id", clientId)
    .lte("effective_at", monthEndIso)
    .order("effective_at", { ascending: true });
  return (data ?? []).map((row) => ({
    client_id: row.client_id as string,
    es_user_id: row.es_user_id as string,
    effective_at: row.effective_at as string,
  }));
}

async function loadClientsWithNonAllowanceBillableServiceInMonth(
  admin: SupabaseClient,
  clientIds: string[],
  monthStart: string,
  monthEnd: string
): Promise<Set<string>> {
  const served = new Set<string>();
  if (clientIds.length === 0) return served;

  const chunkSize = 200;
  for (let i = 0; i < clientIds.length; i += chunkSize) {
    const chunk = clientIds.slice(i, i + chunkSize);
    const { data, error } = await admin
      .from("es_time_entries")
      .select(
        "client_id, duration_minutes, status, flags, service_activity_types ( code, counts_toward_client_billable )"
      )
      .in("client_id", chunk)
      .gte("service_date", monthStart)
      .lte("service_date", monthEnd)
      .neq("status", "rejected");

    if (error) {
      console.error("gvra allowance billable-service load failed:", error.message);
      continue;
    }

    for (const row of data ?? []) {
      const clientId = row.client_id as string | null;
      if (!clientId || served.has(clientId)) continue;
      const embed = row.service_activity_types as
        | { code?: string | null; counts_toward_client_billable?: boolean | null }
        | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
        | null;
      const activity = Array.isArray(embed) ? embed[0] : embed;
      const flags = (row.flags as Record<string, boolean> | null) ?? null;
      if (
        entryIsNonAllowanceBillableService(
          {
            duration_minutes: (row.duration_minutes as number) ?? 0,
            status: (row.status as string | null) ?? null,
            flags,
            counts_toward_client_billable:
              activity?.counts_toward_client_billable ?? null,
            activity_code: activity?.code ?? null,
          },
          activity
        )
      ) {
        served.add(clientId);
      }
    }
  }

  return served;
}

async function loadEligibleClients(
  admin: SupabaseClient,
  serviceNames: string[],
  opts: { monthStart: string; grantTime: Date }
): Promise<{
  eligible: GvraEligibleClient[];
  skippedNonStaff: GvraSkippedNonStaffClient[];
  skippedNoAssignee: GvraSkippedNoAssigneeClient[];
}> {
  const { data: services } = await admin
    .from("services")
    .select("id, name")
    .in("name", serviceNames);
  const serviceIds = (services ?? []).map((s) => s.id as string);
  if (serviceIds.length === 0) {
    return { eligible: [], skippedNonStaff: [], skippedNoAssignee: [] };
  }

  const serviceNameById = new Map(
    (services ?? []).map((s) => [s.id as string, s.name as string])
  );

  const { data: clients, error } = await admin
    .from("clients")
    .select(
      "id, current_service_id, archived_at, intake_status, is_demo, authorization_end_date, created_at"
    )
    .in("current_service_id", serviceIds)
    .neq("intake_status", "discarded");

  if (error) {
    console.error("gvra allowance client load failed:", error.message);
    return { eligible: [], skippedNonStaff: [], skippedNoAssignee: [] };
  }

  const monthEnd = lastDayOfMonthYmd(opts.monthStart);
  const monthKey = monthKeyFromMonthStart(opts.monthStart);
  const monthEndIso = `${monthEnd}T23:59:59.999Z`;

  const candidates = (clients ?? []).filter((row) => row.is_demo !== true);
  const archivedCandidateIds = candidates
    .filter((row) =>
      isArchivedForGvraAllowance(row.archived_at as string | null, opts.grantTime)
    )
    .map((row) => row.id as string);

  const servedArchivedIds = await loadClientsWithNonAllowanceBillableServiceInMonth(
    admin,
    archivedCandidateIds,
    opts.monthStart,
    monthEnd
  );

  const eligible: GvraEligibleClient[] = [];
  const skippedNonStaff: GvraSkippedNonStaffClient[] = [];
  const skippedNoAssignee: GvraSkippedNoAssigneeClient[] = [];

  for (const row of candidates) {
    const clientId = row.id as string;
    const archivedAt = (row.archived_at as string | null) ?? null;
    const qualifies = clientQualifiesForGvraMonthlyAllowance({
      archivedAt,
      isDemo: row.is_demo as boolean | null,
      intakeStatus: row.intake_status as string | null,
      hasNonAllowanceBillableServiceInMonth: servedArchivedIds.has(clientId),
      grantTime: opts.grantTime,
    });
    if (!qualifies) continue;

    const todayYmd = localDateStringInTz(opts.grantTime, STAFF_CLOCK_TIMEZONE);
    const serviceName = serviceNameById.get(row.current_service_id as string) ?? null;
    const authPeriods = await loadAuthorizationPeriodsForClient(
      admin,
      clientId,
      (row.authorization_end_date as string | null) ?? null,
      row.created_at
        ? localDateStringInTz(new Date(row.created_at as string), STAFF_CLOCK_TIMEZONE)
        : null
    );
    if (
      clientAuthorizationEndedForAllowanceGrant({
        authorizations: authPeriods,
        serviceName,
        todayYmd,
      })
    ) {
      continue;
    }

    const currentAssigneeUserId = await loadCurrentAssigneeUserId(admin, clientId);
    let assignmentEvents: AssignmentEventRow[] = [];
    if (!currentAssigneeUserId) {
      assignmentEvents = await loadAssignmentEventsForClient(
        admin,
        clientId,
        monthEndIso
      );
    }
    const esUserId = pickGvraAllowanceAssigneeUserId({
      currentAssigneeUserId,
      assignmentEvents,
      monthKey,
    });

    if (!esUserId) {
      console.warn(
        `gvra allowance: skipping client ${clientId} — no staff assignee found for ${monthKey}`
      );
      skippedNoAssignee.push({ clientId, reason: "no_assignee" });
      continue;
    }

    const { data: assigneeProfile } = await admin
      .from("profiles")
      .select("id, role")
      .eq("id", esUserId)
      .maybeSingle();
    const assigneeRole = (assigneeProfile?.role as string | null) ?? null;
    if (!assigneeIsEligibleForGvraAllowance(assigneeRole)) {
      console.warn(
        `gvra allowance: skipping client ${clientId} — assignee ${esUserId} has non-staff role ${assigneeRole ?? "(null)"} (needs review)`
      );
      skippedNonStaff.push({
        clientId,
        assigneeUserId: esUserId,
        assigneeRole,
      });
      continue;
    }

    eligible.push({ id: clientId, es_user_id: esUserId });
  }
  return { eligible, skippedNonStaff, skippedNoAssignee };
}

/**
 * Grant 2.0 billable hours per IJP/TSE client for a calendar month (Eastern).
 * Idempotent per client + month. Excluded from Active (in-person) ratio via flags.
 *
 * Eligible clients:
 * (a) active (archived_at null) IJP/TSE non-demo clients at grant time;
 * (b) archived IJP/TSE non-demo clients with non-rejected, non-allowance billable
 *     service dated in that month.
 */
export type GvraAllowanceGrantResult = {
  granted: number;
  skipped: number;
  skippedNonStaff: number;
  skippedNonStaffClients: GvraSkippedNonStaffClient[];
  skippedNoAssignee: number;
  skippedNoAssigneeClients: GvraSkippedNoAssigneeClient[];
};

export async function grantGvraMonthlyAllowancesForMonth(
  admin: SupabaseClient,
  opts?: { monthStart?: string; now?: Date }
): Promise<GvraAllowanceGrantResult> {
  const now = opts?.now ?? new Date();
  const monthStart = opts?.monthStart ?? monthStartYmdFromDate(now);
  const serviceDate = lastDayOfMonthYmd(monthStart);

  let activity = await loadActivityTypeByCode(admin, GVRA_ALLOWANCE_ACTIVITY_CODE);
  if (!activity) {
    activity = await loadActivityTypeByCode(admin, "JT-ACT-040");
  }
  if (!activity?.id) {
    console.error("gvra allowance: no activity type for system entries");
    return {
      granted: 0,
      skipped: 0,
      skippedNonStaff: 0,
      skippedNonStaffClients: [],
      skippedNoAssignee: 0,
      skippedNoAssigneeClients: [],
    };
  }

  const {
    eligible: clients,
    skippedNonStaff: skippedNonStaffClients,
    skippedNoAssignee: skippedNoAssigneeClients,
  } = await loadEligibleClients(admin, [...GVRA_MONTHLY_SERVICE_NAMES], {
    monthStart,
    grantTime: now,
  });
  let granted = 0;
  let skipped = skippedNonStaffClients.length + skippedNoAssigneeClients.length;

  for (const client of clients) {
    const { data: existingGrant } = await admin
      .from("gvra_monthly_allowance_grants")
      .select("id")
      .eq("client_id", client.id)
      .eq("service_month", monthStart)
      .maybeSingle();

    if (existingGrant?.id) {
      skipped += 1;
      continue;
    }

    const narrative =
      "GVRA monthly report and paperwork allowance (2.0 billable hours — system)";
    const flags = { gvra_monthly_admin_allowance: true, system_generated: true };

    const insertRow = {
      es_user_id: client.es_user_id,
      client_id: client.id,
      activity_type_id: activity.id,
      service_date: serviceDate,
      duration_minutes: ALLOWANCE_MINUTES,
      narrative,
      linked_source_type: "manual" as const,
      flags,
      status: "approved" as const,
      approved_at: new Date().toISOString(),
      client_present: false,
      delivery_mode: null,
    };

    let entryId: string | null = null;
    const { data: inserted, error: insertErr } = await admin
      .from("es_time_entries")
      .insert(insertRow)
      .select("id")
      .maybeSingle();

    if (insertErr) {
      if (isMissingSchemaError(insertErr.message)) {
        const { data: legacy } = await admin
          .from("es_time_entries")
          .insert({
            es_user_id: client.es_user_id,
            client_id: client.id,
            activity_type_id: activity.id,
            service_date: serviceDate,
            duration_minutes: ALLOWANCE_MINUTES,
            narrative,
            linked_source_type: "manual",
            flags,
            status: "approved",
            approved_at: new Date().toISOString(),
          })
          .select("id")
          .maybeSingle();
        entryId = (legacy?.id as string) ?? null;
      } else {
        console.error("gvra allowance insert failed:", insertErr.message);
        skipped += 1;
        continue;
      }
    } else {
      entryId = (inserted?.id as string) ?? null;
    }

    const { error: grantErr } = await admin.from("gvra_monthly_allowance_grants").insert({
      client_id: client.id,
      service_month: monthStart,
      es_time_entry_id: entryId,
      minutes: ALLOWANCE_MINUTES,
    });

    if (grantErr) {
      console.error("gvra allowance grant ledger failed:", grantErr.message);
      skipped += 1;
      continue;
    }

    granted += 1;
  }

  return {
    granted,
    skipped,
    skippedNonStaff: skippedNonStaffClients.length,
    skippedNonStaffClients,
    skippedNoAssignee: skippedNoAssigneeClients.length,
    skippedNoAssigneeClients,
  };
}

/** Run for the month that just ended (typical cron on 1st of month). */
export async function grantGvraMonthlyAllowancesForPriorMonth(
  admin: SupabaseClient,
  now: Date = new Date()
): Promise<GvraAllowanceGrantResult & { monthStart: string }> {
  const todayYmd = localDateStringInTz(now, STAFF_CLOCK_TIMEZONE);
  const [y, m] = todayYmd.split("-").map(Number);
  const prior = new Date(Date.UTC(y, m - 2, 1, 12, 0, 0));
  const monthStart = monthStartYmdFromDate(prior);
  const result = await grantGvraMonthlyAllowancesForMonth(admin, { monthStart, now });
  return { ...result, monthStart };
}
