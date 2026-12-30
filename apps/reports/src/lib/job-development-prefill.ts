import type { SupabaseClient } from "@supabase/supabase-js";
import { monthDateBounds } from "@wayfinder/supabase/archived-caseload-visibility";
import { IJP_GVRA_REPORT_ALLOWANCE_HOURS } from "@wayfinder/supabase/authorization-warnings-shared";
import {
  CONTACT_LOG_NOTE_ONLY_ACTIVITY_CODE,
  entryCountsTowardClientBillableWithActivity,
  parseServiceActivityTypeEmbed,
  type ClientBillableEntry,
} from "@wayfinder/supabase/client-billable";
import {
  contactLogDisplayText,
  fetchContactLogsWithSchemaFallback,
} from "@wayfinder/supabase/contact-logs-query";
import { formatIjpListHours } from "@wayfinder/supabase/ijp-billing-settings";
import { roundIjpLineHoursFromMinutes } from "@wayfinder/supabase/ijp-billing-lines";
import { isMissingSchemaError } from "@wayfinder/supabase/schema-fallback";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { inferDirectFromPresenceAndDelivery } from "@/lib/gvra-se-timesheet-autofill";

export type JobDevelopmentContactRow = {
  rdate: string;
  business: string;
  contact: string;
  results: string;
};

/** Contact-log billed hours split for Individual Job Placement VMR footers. */
export type IjpBilledHoursBreakdown = {
  direct: number;
  indirect: number;
  unclassified: number;
};

type LinkedContactLogTimeEntry = ClientBillableEntry & {
  linked_source_id: string;
  service_date: string;
  status?: string | null;
  service_activity_types?:
    | { code?: string | null; counts_toward_client_billable?: boolean | null }
    | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
    | null;
};

const REPORT_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** Validate `YYYY-MM` and return inclusive America/New_York service-date bounds. */
export function reportMonthBounds(month: string): { start: string; end: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month.trim());
  if (!match) return null;
  const mon = Number(match[2]);
  if (mon < 1 || mon > 12) return null;
  return monthDateBounds(month.trim());
}

export function effectiveContactLogServiceDateYmd(
  createdAt: string,
  linkedEntry?: { service_date?: string | null } | null
): string {
  if (linkedEntry?.service_date) {
    return linkedEntry.service_date.slice(0, 10);
  }
  return localDateStringInTz(new Date(createdAt), STAFF_CLOCK_TIMEZONE);
}

export function isYmdInInclusiveRange(ymd: string, start: string, end: string): boolean {
  return ymd >= start && ymd <= end;
}

export function billedHoursForContactLogTimeEntry(
  entry: (ClientBillableEntry & { status?: string | null; service_activity_types?: LinkedContactLogTimeEntry["service_activity_types"] }) | null | undefined
): number | null {
  if (!entry) return null;
  if ((entry.status ?? "").toLowerCase() === "rejected") return null;
  const activity = parseServiceActivityTypeEmbed(
    entry.service_activity_types as Parameters<typeof parseServiceActivityTypeEmbed>[0]
  );
  if (activity?.code === CONTACT_LOG_NOTE_ONLY_ACTIVITY_CODE) return null;
  if (!entryCountsTowardClientBillableWithActivity(entry, activity)) return null;
  const hours = roundIjpLineHoursFromMinutes(entry.duration_minutes);
  return hours > 0 ? hours : null;
}

export function formatContactLogNarrativeLine(
  whenLabel: string,
  outcome: string,
  billedHours: number | null
): string {
  const base = `${whenLabel} — ${outcome}`;
  if (billedHours == null) return base;
  return `${base} (${formatIjpListHours(billedHours)} billed hrs)`;
}

/**
 * Public progress-note text for GVRA / JTSG / TN report autofill.
 * Intentionally ignores `contact_logs.notes` (internal ES notes).
 */
export function contactLogPublicTextForReport(log: {
  public_outcome?: string | null;
  outcome?: string | null;
  notes?: string | null;
}): string {
  return contactLogDisplayText({
    public_outcome: log.public_outcome,
    outcome: log.outcome,
    notes: null,
  });
}

/**
 * Body lines contributed by one contact log on a monthly services narrative.
 * Internal notes are never included.
 */
export function contactLogNarrativeBodyLinesForReport(opts: {
  whenLabel: string;
  public_outcome?: string | null;
  outcome?: string | null;
  notes?: string | null;
  billedHours: number | null;
}): string[] {
  const outcome = contactLogPublicTextForReport(opts) || "Contact";
  return [formatContactLogNarrativeLine(opts.whenLabel, outcome, opts.billedHours)];
}

export function monthYearLabelForReport(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return monthKey.trim();
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const date = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function sumContactLogLineBilledHours(lineHours: Array<number | null>): number {
  const sum = lineHours.reduce<number>((total, h) => total + (h ?? 0), 0);
  return Math.round(sum * 2) / 2;
}

export function sumIjpBilledHoursBreakdown(
  classified: Array<{ hours: number; isDirect: boolean | null }>
): IjpBilledHoursBreakdown {
  let direct = 0;
  let indirect = 0;
  let unclassified = 0;
  for (const row of classified) {
    if (!(row.hours > 0)) continue;
    if (row.isDirect === true) direct += row.hours;
    else if (row.isDirect === false) indirect += row.hours;
    else unclassified += row.hours;
  }
  return {
    direct: Math.round(direct * 2) / 2,
    indirect: Math.round(indirect * 2) / 2,
    unclassified: Math.round(unclassified * 2) / 2,
  };
}

export function formatMonthlyBilledHoursTotalLine(
  monthKey: string,
  contactLogHoursSum: number,
  gvraReportingIncluded: boolean,
  ijpBreakdown?: IjpBilledHoursBreakdown | null
): string {
  const allowance = gvraReportingIncluded ? IJP_GVRA_REPORT_ALLOWANCE_HOURS : 0;
  const total = Math.round((contactLogHoursSum + allowance) * 2) / 2;
  const monthLabel = monthYearLabelForReport(monthKey);
  let totalLine = `Total billed hours for ${monthLabel}: ${formatIjpListHours(total)}`;
  if (gvraReportingIncluded) {
    totalLine += ` (includes ${formatIjpListHours(IJP_GVRA_REPORT_ALLOWANCE_HOURS)} GVRA monthly reporting hours)`;
  }
  if (!ijpBreakdown) return totalLine;

  const lines = [
    `Direct billed hours for ${monthLabel}: ${formatIjpListHours(ijpBreakdown.direct)}`,
    `Indirect billed hours for ${monthLabel}: ${formatIjpListHours(ijpBreakdown.indirect)}`,
  ];
  if (ijpBreakdown.unclassified > 0) {
    lines.push(
      `Unclassified billed hours for ${monthLabel}: ${formatIjpListHours(ijpBreakdown.unclassified)}`
    );
  }
  lines.push(totalLine);
  return lines.join("\n");
}

export function assembleContactLogMonthNarrative(opts: {
  monthKey: string;
  bodyLines: string[];
  contactLogHoursSum: number;
  gvraReportingIncluded: boolean;
  /** Individual Job Placement only: direct / indirect / total under Summary of Services. */
  ijpBreakdown?: IjpBilledHoursBreakdown | null;
}): string {
  const parts = [...opts.bodyLines];
  if (parts.length > 0) {
    parts.push("");
  }
  parts.push(
    formatMonthlyBilledHoursTotalLine(
      opts.monthKey,
      opts.contactLogHoursSum,
      opts.gvraReportingIncluded,
      opts.ijpBreakdown
    )
  );
  return parts.join("\n").trim();
}

function formatReportDateFromYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return REPORT_DATE.format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));
}

async function loadContactLogsForClient(admin: SupabaseClient, clientId: string) {
  return fetchContactLogsWithSchemaFallback(async (cols) => {
    const result = await admin
      .from("contact_logs")
      .select(cols)
      .eq("client_id", clientId)
      .order("created_at", { ascending: true });
    return {
      data: (result.data as Record<string, unknown>[] | null) ?? null,
      error: result.error,
    };
  });
}

async function loadLinkedContactLogTimeEntries(
  admin: SupabaseClient,
  clientId: string
): Promise<Map<string, LinkedContactLogTimeEntry>> {
  const { data, error } = await admin
    .from("es_time_entries")
    .select(
      `linked_source_id, service_date, duration_minutes, flags, client_present, delivery_mode, status,
       service_activity_types ( code, counts_toward_client_billable )`
    )
    .eq("client_id", clientId)
    .eq("linked_source_type", "contact_log")
    .neq("status", "rejected");

  if (error) {
    if (!isMissingSchemaError(error.message)) {
      console.error("loadLinkedContactLogTimeEntries:", error.message);
    }
    return new Map();
  }

  const byContactLog = new Map<string, LinkedContactLogTimeEntry>();
  for (const row of data ?? []) {
    const id = (row.linked_source_id as string | null) ?? "";
    if (!id) continue;
    const existing = byContactLog.get(id);
    const candidate = row as LinkedContactLogTimeEntry;
    if (!existing) {
      byContactLog.set(id, candidate);
      continue;
    }
    const existingDate = existing.service_date.slice(0, 10);
    const candidateDate = candidate.service_date.slice(0, 10);
    if (candidateDate > existingDate) {
      byContactLog.set(id, candidate);
    }
  }
  return byContactLog;
}

async function gvraReportingGrantedForMonth(
  admin: SupabaseClient,
  clientId: string,
  monthKey: string
): Promise<boolean> {
  const { data, error } = await admin
    .from("gvra_monthly_allowance_grants")
    .select("id")
    .eq("client_id", clientId)
    .eq("service_month", `${monthKey}-01`)
    .limit(1);

  if (error) {
    if (!isMissingSchemaError(error.message)) {
      console.error("gvraReportingGrantedForMonth:", error.message);
    }
    return false;
  }
  return (data ?? []).length > 0;
}

type PreparedContactLogMonth = {
  logs: Array<{
    log: Record<string, unknown>;
    serviceDateYmd: string;
    billedHours: number | null;
    isDirect: boolean | null;
  }>;
  gvraReportingIncluded: boolean;
};

async function prepareContactLogsForReportMonth(
  admin: SupabaseClient,
  clientId: string,
  monthKey: string
): Promise<PreparedContactLogMonth | null> {
  const bounds = reportMonthBounds(monthKey);
  if (!bounds) return null;

  const [rawLogs, linkedByContactLog, gvraReportingIncluded] = await Promise.all([
    loadContactLogsForClient(admin, clientId),
    loadLinkedContactLogTimeEntries(admin, clientId),
    gvraReportingGrantedForMonth(admin, clientId, monthKey),
  ]);

  const logs = rawLogs
    .map((log) => {
      const id = log.id as string;
      const linked = id ? linkedByContactLog.get(id) ?? null : null;
      const createdAt = log.created_at as string;
      const serviceDateYmd = effectiveContactLogServiceDateYmd(createdAt, linked);
      if (!isYmdInInclusiveRange(serviceDateYmd, bounds.start, bounds.end)) {
        return null;
      }
      const billedHours = billedHoursForContactLogTimeEntry(linked);
      return {
        log,
        serviceDateYmd,
        billedHours,
        isDirect:
          billedHours == null || !linked
            ? null
            : inferDirectFromPresenceAndDelivery(linked),
      };
    })
    .filter((row): row is NonNullable<typeof row> => row != null)
    .sort((a, b) => {
      const byDate = a.serviceDateYmd.localeCompare(b.serviceDateYmd);
      if (byDate !== 0) return byDate;
      return String(a.log.created_at).localeCompare(String(b.log.created_at));
    });

  return { logs, gvraReportingIncluded };
}

export type BuildJobDevelopmentOptions = {
  /**
   * When true (Individual Job Placement clients on the JTSG VMR), append
   * direct / indirect / total billed hours under Summary of Services.
   * WRT and Job Coaching leave this false.
   */
  includeIjpDirectIndirectBreakdown?: boolean;
};

/** Build job development / monthly services narrative from Wayfinder contact logs for the reporting month. */
export async function buildJobDevelopmentFromContactLogs(
  admin: SupabaseClient,
  clientId: string,
  month: string,
  options: BuildJobDevelopmentOptions = {}
): Promise<string> {
  const prepared = await prepareContactLogsForReportMonth(admin, clientId, month);
  if (!prepared || prepared.logs.length === 0) {
    return "";
  }

  const bodyLines: string[] = [];
  const hourValues: Array<number | null> = [];
  const classified: Array<{ hours: number; isDirect: boolean | null }> = [];

  for (const { log, serviceDateYmd, billedHours, isDirect } of prepared.logs) {
    const when = formatReportDateFromYmd(serviceDateYmd);
    const outcome = contactLogPublicTextForReport(log) || "Contact";
    bodyLines.push(formatContactLogNarrativeLine(when, outcome, billedHours));
    hourValues.push(billedHours);
    if (billedHours != null && billedHours > 0) {
      classified.push({ hours: billedHours, isDirect });
    }
    // Never append contact_logs.notes — that column is ES-only internal notes
    // and must not appear on GVRA / JTSG / TN monthly report narratives.
    bodyLines.push("");
  }

  while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1] === "") {
    bodyLines.pop();
  }

  const contactLogHoursSum = sumContactLogLineBilledHours(hourValues);
  const ijpBreakdown = options.includeIjpDirectIndirectBreakdown
    ? sumIjpBilledHoursBreakdown(classified)
    : null;

  return assembleContactLogMonthNarrative({
    monthKey: month,
    bodyLines,
    contactLogHoursSum,
    gvraReportingIncluded: prepared.gvraReportingIncluded,
    ijpBreakdown,
  });
}

function toIsoDate(value: string): string {
  return value.slice(0, 10);
}

function utcMonthCreatedAtBounds(month: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (mon < 1 || mon > 12) return null;
  const from = `${month}-01T00:00:00.000Z`;
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const to = `${month}-${String(lastDay).padStart(2, "0")}T23:59:59.999Z`;
  return { from, to };
}

/** Structured job-development contact rows for TN IPS monthly progress table prefill. */
export async function buildJobDevelopmentContactRows(
  admin: SupabaseClient,
  clientId: string,
  month: string
): Promise<JobDevelopmentContactRow[]> {
  const bounds = reportMonthBounds(month);
  const createdBounds = utcMonthCreatedAtBounds(month);
  if (!bounds || !createdBounds) return [];

  const [prepared, { data: applications }, { data: timeEntries }] = await Promise.all([
    prepareContactLogsForReportMonth(admin, clientId, month),
    admin
      .from("applications")
      .select("created_at, company_name, status, notes")
      .eq("client_id", clientId)
      .gte("created_at", createdBounds.from)
      .lte("created_at", createdBounds.to)
      .order("created_at", { ascending: true }),
    admin
      .from("es_time_entries")
      .select("service_date, narrative, service_activity_types(name, category, wayfinder_source_hint)")
      .eq("client_id", clientId)
      .gte("service_date", bounds.start)
      .lte("service_date", bounds.end)
      .order("service_date", { ascending: true }),
  ]);

  const rows: JobDevelopmentContactRow[] = [];

  for (const app of applications ?? []) {
    const business = (app.company_name as string | null)?.trim() ?? "";
    const status = (app.status as string | null)?.trim() ?? "";
    const notes = (app.notes as string | null)?.trim() ?? "";
    const results = [status, notes].filter(Boolean).join(" — ") || "Application activity";
    rows.push({
      rdate: toIsoDate(app.created_at as string),
      business,
      contact: "",
      results,
    });
  }

  for (const { log, serviceDateYmd } of prepared?.logs ?? []) {
    const results = contactLogPublicTextForReport(log);
    if (!results) continue;
    rows.push({
      rdate: serviceDateYmd,
      business: "",
      contact: "",
      results,
    });
  }

  for (const entry of timeEntries ?? []) {
    const activity = entry.service_activity_types as
      | { name?: string; category?: string; wayfinder_source_hint?: string }
      | null
      | undefined;
    const hint = `${activity?.name ?? ""} ${activity?.category ?? ""} ${activity?.wayfinder_source_hint ?? ""}`.toLowerCase();
    if (!hint.includes("job development") && !hint.includes("employer") && !hint.includes("application")) {
      continue;
    }
    const narrative = (entry.narrative as string | null)?.trim() ?? "";
    if (!narrative) continue;
    rows.push({
      rdate: entry.service_date as string,
      business: "",
      contact: "",
      results: narrative,
    });
  }

  rows.sort((a, b) => a.rdate.localeCompare(b.rdate));

  const deduped: JobDevelopmentContactRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.rdate}|${row.business}|${row.results}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
    if (deduped.length >= 7) break;
  }

  return deduped;
}