/**
 * Soft-visibility for already-archived clients that still owe a monthly report.
 *
 * Active clients (archived_at unset) are never affected — completing a report must
 * not hide or archive them. This module only decides whether an archived client
 * stays on the assigned specialist's default caseload (with an Archived badge)
 * or is hidden behind “View archived”.
 *
 * Window: current + prior calendar month (America/New_York), matching service_date.
 * A month owes a report when the client had billable service or a GVRA reporting
 * allowance that month and the required formal report is not yet recorded.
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

/** A single month owes a report when there was service/allowance and no formal submission. */
export function monthStillOwesMonthlyReport(opts: {
  hadServiceOrAllowance: boolean;
  reportCompleted: boolean;
}): boolean {
  return opts.hadServiceOrAllowance === true && opts.reportCompleted !== true;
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

  const [serviceMonths, completions] = await Promise.all([
    loadServiceOrAllowanceMonthsByClient(admin, clientIds, months),
    loadFormalReportCompletions(admin, clientIds, months, slugs),
  ]);

  for (const client of withSlug) {
    const monthsWithActivity = serviceMonths.get(client.id);
    if (!monthsWithActivity || monthsWithActivity.size === 0) continue;

    for (const monthKey of months) {
      if (!monthsWithActivity.has(monthKey)) continue;
      const reportCompleted = completions.has(
        completionKey(client.id, monthKey, client.slug)
      );
      if (
        monthStillOwesMonthlyReport({
          hadServiceOrAllowance: true,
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
