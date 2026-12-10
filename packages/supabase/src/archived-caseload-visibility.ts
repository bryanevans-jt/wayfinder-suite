/**
 * Soft-visibility for already-archived clients that still owe a monthly report.
 *
 * Active clients (archived_at unset) are never affected — completing a report must
 * not hide or archive them. This module only decides whether an archived client
 * stays on the assigned specialist's default caseload (with an Archived badge)
 * or is hidden behind “View archived”.
 *
 * Window: current + prior calendar month (America/New_York), matching service_date.
 * A month owes a report when the client had billable service, a GVRA reporting
 * allowance, **or at least one contact log** that month, and the required formal
 * report is not yet recorded. (Bryan: even a single contact log means a monthly
 * report is needed so closed/archived clients are not missed.)
 *
 * Required report by program:
 * - Traditional Supported Employment → GVRA SE Monthly (`seMonthly`)
 * - IJP / WRT / Job Coaching → JTSG Vocational Monthly (`jtsgvmr`)
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isIndividualJobPlacementServiceName } from "@wayfinder/branding";
import {
  entryCountsTowardClientBillableWithActivity,
  isGvraMonthlyAllowanceEntry,
  type ClientBillableEntry,
} from "./client-billable";
import { isRemovedFromEsCaseload } from "./client-archive";
import { serviceSupportsAuthorizedHoursFields } from "./referral-authorization-fields";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "./staff-time-clock-shared";

export type MonthlyFormalReportSlug = "seMonthly" | "jtsgvmr";

export type ArchivedCaseloadClientInput = {
  id: string;
  archived_at?: string | null;
  current_service_id?: string | null;
};

/** YYYY-MM keys for the soft-visibility window: current month, then prior month. */
export function caseloadReportVisibilityMonthKeys(
  now: Date = new Date()
): { currentMonth: string; priorMonth: string; months: [string, string] } {
  const ymd = localDateStringInTz(now, STAFF_CLOCK_TIMEZONE);
  const [y, m] = ymd.split("-").map(Number);
  const currentMonth = `${y}-${String(m).padStart(2, "0")}`;
  const priorM = m === 1 ? 12 : m - 1;
  const priorY = m === 1 ? y - 1 : y;
  const priorMonth = `${priorY}-${String(priorM).padStart(2, "0")}`;
  return { currentMonth, priorMonth, months: [currentMonth, priorMonth] };
}

export function monthDateBounds(monthKey: string): { start: string; end: string } {
  const [y, m] = monthKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0, 12, 0, 0)).getUTCDate();
  return {
    start: `${monthKey}-01`,
    end: `${monthKey}-${String(lastDay).padStart(2, "0")}`,
  };
}

/** TSE → seMonthly; IJP / WRT / Job Coaching → jtsgvmr; otherwise no monthly obligation. */
export function monthlyFormalReportSlugForServiceName(
  serviceName: string | null | undefined
): MonthlyFormalReportSlug | null {
  const n = (serviceName ?? "").trim().toLowerCase();
  if (!n) return null;

  if (n.includes("traditional supported employment")) {
    return "seMonthly";
  }
  // Customized SE and other programs are out of scope for this soft-visibility rule.
  if (n.includes("customized supported employment")) {
    return null;
  }

  if (
    isIndividualJobPlacementServiceName(serviceName) ||
    serviceSupportsAuthorizedHoursFields(serviceName)
  ) {
    return "jtsgvmr";
  }

  return null;
}

/**
 * Pure gate: archived clients stay on the default caseload only while they still
 * owe a monthly report in the visibility window. Active clients always stay.
 */
export function staysOnDefaultCaseloadDespiteArchive(opts: {
  archivedAt: string | null | undefined;
  owesMonthlyReportInVisibilityWindow: boolean;
}): boolean {
  if (!isRemovedFromEsCaseload(opts.archivedAt)) {
    return true;
  }
  return opts.owesMonthlyReportInVisibilityWindow === true;
}

/**
 * Reportable activity for month M: existing billable/allowance rules, plus any
 * contact log dated in that month (linked time-entry service_date when present,
 * otherwise America/New_York calendar date of created_at).
 */
export function monthHasReportableActivity(opts: {
  hadServiceOrAllowance: boolean;
  hadContactLog: boolean;
}): boolean {
  return opts.hadServiceOrAllowance === true || opts.hadContactLog === true;
}

/**
 * Pure inclusion for closed/archived clients on a specialist's month-M report list.
 * Active clients keep existing caseload rules; this only gates the "newly appear
 * because of activity" path for archived/closed.
 */
export function archivedClientIncludedInMonthlyReportList(opts: {
  hadServiceOrAllowance: boolean;
  hadContactLog: boolean;
}): boolean {
  return monthHasReportableActivity(opts);
}

/** A single month owes a report when there was reportable activity and no formal submission. */
export function monthStillOwesMonthlyReport(opts: {
  hadServiceOrAllowance: boolean;
  /** At least one contact log dated in the month (any status client). */
  hadContactLog?: boolean;
  reportCompleted: boolean;
}): boolean {
  return (
    monthHasReportableActivity({
      hadServiceOrAllowance: opts.hadServiceOrAllowance,
      hadContactLog: opts.hadContactLog === true,
    }) && opts.reportCompleted !== true
  );
}

/** Prefer linked time-entry service_date; else created_at in America/New_York. */
export function effectiveContactLogServiceDateYmd(
  createdAt: string,
  linkedServiceDate?: string | null
): string {
  if (linkedServiceDate) {
    return linkedServiceDate.slice(0, 10);
  }
  return localDateStringInTz(new Date(createdAt), STAFF_CLOCK_TIMEZONE);
}

export function entryCountsAsServiceOrReportingAllowance(
  entry: ClientBillableEntry & { status?: string | null },
  activity:
    | { code?: string | null; counts_toward_client_billable?: boolean | null }
    | null
    | undefined
): boolean {
  if ((entry.status ?? "").toLowerCase() === "rejected") return false;
  if (isGvraMonthlyAllowanceEntry(entry)) return true;
  return entryCountsTowardClientBillableWithActivity(entry, activity);
}

function completionKey(
  clientId: string,
  monthKey: string,
  slug: MonthlyFormalReportSlug
): string {
  return `${clientId}|${monthKey}|${slug}`;
}

/**
 * Normalize JTSG VMR month-of-service values to YYYY-MM.
 * Newer forms store `2026-11`; a few legacy snapshots use ranges like `11/01-11/30`.
 */
export function reportingMonthFromJtsgVmrFields(
  rawMonth: string | null | undefined,
  fallbackCreatedAt?: string | null
): string | null {
  const raw = (rawMonth ?? "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}$/.test(raw)) return raw;

  const withYear = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (withYear) {
    const month = Number(withYear[1]);
    const year = Number(withYear[3]);
    if (month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, "0")}`;
    }
  }

  const monthOnly = raw.match(/^(\d{1,2})\/(\d{1,2})(?:\s*[-–]\s*\d{1,2}\/\d{1,2})?$/);
  if (monthOnly) {
    const month = Number(monthOnly[1]);
    if (month < 1 || month > 12) return null;
    const created = fallbackCreatedAt ? Date.parse(fallbackCreatedAt) : NaN;
    if (Number.isNaN(created)) return null;
    const year = new Date(created).getUTCFullYear();
    return `${year}-${String(month).padStart(2, "0")}`;
  }

  return null;
}

export function reportingMonthFromJtsgVmrSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
  fallbackCreatedAt?: string | null
): string | null {
  if (!snapshot) return null;
  const raw = snapshot.MonthofService ?? snapshot.MonthOfService ?? snapshot.Month ?? snapshot.month;
  return reportingMonthFromJtsgVmrFields(
    raw == null ? null : String(raw),
    fallbackCreatedAt
  );
}

async function loadFormalReportCompletions(
  admin: SupabaseClient,
  clientIds: string[],
  months: string[],
  slugs: MonthlyFormalReportSlug[]
): Promise<Set<string>> {
  const completed = new Set<string>();
  if (clientIds.length === 0 || months.length === 0 || slugs.length === 0) {
    return completed;
  }

  const monthSet = new Set(months);

  const { data: formal } = await admin
    .from("formal_report_submissions")
    .select("wayfinder_client_id, reporting_month, report_type_slug")
    .in("wayfinder_client_id", clientIds)
    .in("reporting_month", months)
    .in("report_type_slug", slugs);

  for (const row of formal ?? []) {
    const clientId = row.wayfinder_client_id as string | null;
    const month = row.reporting_month as string | null;
    const slug = row.report_type_slug as string | null;
    if (!clientId || !month || (slug !== "seMonthly" && slug !== "jtsgvmr")) continue;
    completed.add(completionKey(clientId, month, slug));
  }

  // Historical JTSG VMR rows were saved with reporting_month null; derive from snapshot.
  if (slugs.includes("jtsgvmr")) {
    const { data: legacyVmr } = await admin
      .from("formal_report_submissions")
      .select("wayfinder_client_id, reporting_month, report_type_slug, field_snapshot, created_at")
      .in("wayfinder_client_id", clientIds)
      .eq("report_type_slug", "jtsgvmr")
      .is("reporting_month", null);

    for (const row of legacyVmr ?? []) {
      const clientId = row.wayfinder_client_id as string | null;
      if (!clientId) continue;
      const snapshot = (row.field_snapshot as Record<string, unknown> | null) ?? null;
      const month = reportingMonthFromJtsgVmrSnapshot(
        snapshot,
        (row.created_at as string | null) ?? null
      );
      if (!month || !monthSet.has(month)) continue;
      completed.add(completionKey(clientId, month, "jtsgvmr"));
    }
  }

  // Legacy SE monthly table — only applies to seMonthly.
  if (slugs.includes("seMonthly")) {
    const { data: legacy } = await admin
      .from("monthly_se_reports")
      .select("wayfinder_client_id, last_submitted_month")
      .in("wayfinder_client_id", clientIds)
      .in("last_submitted_month", months);

    for (const row of legacy ?? []) {
      const clientId = row.wayfinder_client_id as string | null;
      const month = row.last_submitted_month as string | null;
      if (!clientId || !month) continue;
      completed.add(completionKey(clientId, month, "seMonthly"));
    }
  }

  return completed;
}

async function loadServiceOrAllowanceMonthsByClient(
  admin: SupabaseClient,
  clientIds: string[],
  months: string[]
): Promise<Map<string, Set<string>>> {
  const byClient = new Map<string, Set<string>>();
  if (clientIds.length === 0 || months.length === 0) return byClient;

  const starts = months.map((m) => monthDateBounds(m).start);
  const ends = months.map((m) => monthDateBounds(m).end);
  const rangeStart = starts.sort()[0]!;
  const rangeEnd = ends.sort().at(-1)!;

  const chunkSize = 200;
  for (let i = 0; i < clientIds.length; i += chunkSize) {
    const chunk = clientIds.slice(i, i + chunkSize);
    const { data, error } = await admin
      .from("es_time_entries")
      .select(
        "client_id, service_date, duration_minutes, status, flags, service_activity_types ( code, counts_toward_client_billable )"
      )
      .in("client_id", chunk)
      .gte("service_date", rangeStart)
      .lte("service_date", rangeEnd)
      .neq("status", "rejected");

    if (error) {
      console.error("archived caseload visibility time-entry load failed:", error.message);
      continue;
    }

    for (const row of data ?? []) {
      const clientId = row.client_id as string | null;
      const serviceDate = row.service_date as string | null;
      if (!clientId || !serviceDate || serviceDate.length < 7) continue;
      const monthKey = serviceDate.slice(0, 7);
      if (!months.includes(monthKey)) continue;

      const embed = row.service_activity_types as
        | { code?: string | null; counts_toward_client_billable?: boolean | null }
        | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
        | null;
      const activity = Array.isArray(embed) ? embed[0] : embed;
      const flags = (row.flags as Record<string, boolean> | null) ?? null;
      const qualifies = entryCountsAsServiceOrReportingAllowance(
        {
          duration_minutes: (row.duration_minutes as number) ?? 0,
          status: (row.status as string | null) ?? null,
          flags,
          counts_toward_client_billable: activity?.counts_toward_client_billable ?? null,
          activity_code: activity?.code ?? null,
        },
        activity
      );
      if (!qualifies) continue;

      const set = byClient.get(clientId) ?? new Set<string>();
      set.add(monthKey);
      byClient.set(clientId, set);
    }
  }

  return byClient;
}

/**
 * Months with at least one contact log for each client.
 * Dates use linked time-entry service_date when present, else created_at in ET.
 */
async function loadContactLogMonthsByClient(
  admin: SupabaseClient,
  clientIds: string[],
  months: string[]
): Promise<Map<string, Set<string>>> {
  const byClient = new Map<string, Set<string>>();
  if (clientIds.length === 0 || months.length === 0) return byClient;

  const starts = months.map((m) => monthDateBounds(m).start);
  const ends = months.map((m) => monthDateBounds(m).end);
  const rangeStart = starts.sort()[0]!;
  const rangeEnd = ends.sort().at(-1)!;
  // Pad created_at window by one day either side so ET day boundaries aren't clipped.
  const createdFrom = `${rangeStart}T00:00:00.000Z`;
  const createdToExclusiveDay = (() => {
    const [y, m, d] = rangeEnd.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 2, 0, 0, 0));
    return next.toISOString();
  })();

  const monthSet = new Set(months);
  const chunkSize = 200;
  for (let i = 0; i < clientIds.length; i += chunkSize) {
    const chunk = clientIds.slice(i, i + chunkSize);
    const { data: logs, error } = await admin
      .from("contact_logs")
      .select("id, client_id, created_at")
      .in("client_id", chunk)
      .gte("created_at", createdFrom)
      .lt("created_at", createdToExclusiveDay);

    if (error) {
      console.error("archived caseload visibility contact-log load failed:", error.message);
      continue;
    }

    const logRows = logs ?? [];
    if (logRows.length === 0) continue;

    const logIds = logRows.map((r) => r.id as string).filter(Boolean);
    const linkedByLog = new Map<string, string>();
    if (logIds.length > 0) {
      const { data: linked, error: linkedErr } = await admin
        .from("es_time_entries")
        .select("linked_source_id, service_date")
        .eq("linked_source_type", "contact_log")
        .in("linked_source_id", logIds)
        .neq("status", "rejected");
      if (linkedErr) {
        console.error(
          "archived caseload visibility linked contact-log entries failed:",
          linkedErr.message
        );
      } else {
        for (const row of linked ?? []) {
          const id = row.linked_source_id as string | null;
          const serviceDate = (row.service_date as string | null)?.slice(0, 10) ?? null;
          if (!id || !serviceDate) continue;
          const existing = linkedByLog.get(id);
          if (!existing || serviceDate > existing) {
            linkedByLog.set(id, serviceDate);
          }
        }
      }
    }

    for (const row of logRows) {
      const clientId = row.client_id as string | null;
      const createdAt = row.created_at as string | null;
      const logId = row.id as string | null;
      if (!clientId || !createdAt) continue;
      const ymd = effectiveContactLogServiceDateYmd(
        createdAt,
        logId ? linkedByLog.get(logId) ?? null : null
      );
      const monthKey = ymd.slice(0, 7);
      if (!monthSet.has(monthKey)) continue;
      const set = byClient.get(clientId) ?? new Set<string>();
      set.add(monthKey);
      byClient.set(clientId, set);
    }
  }

  return byClient;
}

function mergeMonthSets(
  a: Map<string, Set<string>>,
  b: Map<string, Set<string>>
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [clientId, months] of a) {
    out.set(clientId, new Set(months));
  }
  for (const [clientId, months] of b) {
    const set = out.get(clientId) ?? new Set<string>();
    for (const m of months) set.add(m);
    out.set(clientId, set);
  }
  return out;
}

/**
 * Among the given rows, return ids of archived clients that still owe a monthly
 * report in the current/prior-month window (and should stay on the default caseload).
 * Active (non-archived) ids are never returned.
 */
export async function loadArchivedClientIdsOwingMonthlyReports(
  admin: SupabaseClient,
  clients: ArchivedCaseloadClientInput[],
  serviceNameById: Map<string, string>,
  now: Date = new Date(),
  /** Override the current/prior window (e.g. missing-report cron for one reporting month). */
  monthKeys?: string[]
): Promise<Set<string>> {
  const owing = new Set<string>();
  const archived = clients.filter((c) => isRemovedFromEsCaseload(c.archived_at));
  if (archived.length === 0) return owing;

  const withSlug: Array<{
    id: string;
    slug: MonthlyFormalReportSlug;
  }> = [];
  for (const client of archived) {
    const serviceId = client.current_service_id ?? null;
    const serviceName = serviceId ? serviceNameById.get(serviceId) ?? null : null;
    const slug = monthlyFormalReportSlugForServiceName(serviceName);
    if (!slug) continue;
    withSlug.push({ id: client.id, slug });
  }
  if (withSlug.length === 0) return owing;

  const months = (monthKeys?.length
    ? monthKeys
    : caseloadReportVisibilityMonthKeys(now).months) as string[];
  const clientIds = withSlug.map((c) => c.id);
  const slugs = [...new Set(withSlug.map((c) => c.slug))];

  const [serviceMonths, contactMonths, completions] = await Promise.all([
    loadServiceOrAllowanceMonthsByClient(admin, clientIds, months),
    loadContactLogMonthsByClient(admin, clientIds, months),
    loadFormalReportCompletions(admin, clientIds, months, slugs),
  ]);
  const activityMonths = mergeMonthSets(serviceMonths, contactMonths);

  for (const client of withSlug) {
    const monthsWithActivity = activityMonths.get(client.id);
    if (!monthsWithActivity || monthsWithActivity.size === 0) continue;

    for (const monthKey of months) {
      if (!monthsWithActivity.has(monthKey)) continue;
      const reportCompleted = completions.has(
        completionKey(client.id, monthKey, client.slug)
      );
      if (
        monthStillOwesMonthlyReport({
          hadServiceOrAllowance: serviceMonths.get(client.id)?.has(monthKey) === true,
          hadContactLog: contactMonths.get(client.id)?.has(monthKey) === true,
          reportCompleted,
        })
      ) {
        owing.add(client.id);
        break;
      }
    }
  }

  return owing;
}

/**
 * Filter helper for default caseload lists: keep active clients, plus archived
 * clients that still owe a monthly report in the visibility window.
 */
export async function filterClientsForDefaultCaseloadVisibility<
  T extends ArchivedCaseloadClientInput,
>(
  admin: SupabaseClient,
  clients: T[],
  serviceNameById: Map<string, string>,
  now: Date = new Date()
): Promise<T[]> {
  const archived = clients.filter((c) => isRemovedFromEsCaseload(c.archived_at));
  if (archived.length === 0) {
    return clients.filter((c) => !isRemovedFromEsCaseload(c.archived_at));
  }

  const owingIds = await loadArchivedClientIdsOwingMonthlyReports(
    admin,
    archived,
    serviceNameById,
    now
  );

  return clients.filter((c) =>
    staysOnDefaultCaseloadDespiteArchive({
      archivedAt: c.archived_at,
      owesMonthlyReportInVisibilityWindow: owingIds.has(c.id),
    })
  );
}
