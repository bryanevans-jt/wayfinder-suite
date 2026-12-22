import {
  fillGvraSeTimesheetPdf,
  isGvraSeTemplateMissingError,
  resolveGvraSeTimesheetTemplatePath,
  type GvraSeTimesheetEntry,
  type GvraSeTimesheetFillInput,
  GVRA_SE_TIMESHEET_TEMPLATE_MISSING,
} from "@wayfinder/gvra-se-pdf";
import type { EsTimeEntryRow } from "@/lib/es-time-data";
import { displayServiceTimes } from "@wayfinder/supabase/es-time-tracking";
import { parseGvraSeActivityCategories } from "@wayfinder/supabase/gvra-se-activity";
import { shouldUseGvraSeTimesheetPdfLayout } from "@wayfinder/supabase/gvra-se-timesheet-signatures";

const MISSING_TIME_PLACEHOLDER = "—";

/** GVRA SE Dates of Service field: MM/DD/YYYY - MM/DD/YYYY for the full calendar month. */
export function gvraSeDatesOfServiceFromMonthKey(monthKey: string): string {
  const month = String(monthKey ?? "").trim().slice(0, 7);
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return "";
  const y = Number(match[1]);
  const m = Number(match[2]);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  const ddLast = String(lastDay).padStart(2, "0");
  return `${mm}/01/${y} - ${mm}/${ddLast}/${y}`;
}

function isGvraSeDatesOfServiceLabel(label: string): boolean {
  return /^\d{2}\/\d{2}\/\d{4}\s*-\s*\d{2}\/\d{2}\/\d{4}$/.test(label.trim());
}

/**
 * GVRA SE single-client PDF exports include every team member's entries for that client in the month.
 */
export function shouldLoadClientScopedMonthEntriesForGvraSePdf(opts: {
  clientId: string | null | undefined;
  serviceName: string | null | undefined;
  monthKey: string;
}): boolean {
  if (!opts.clientId?.trim()) return false;
  return shouldUseGvraSeTimesheetPdfLayout({
    serviceName: opts.serviceName,
    monthKey: opts.monthKey,
  });
}

export function gvraSeDisplayServiceTimes(entry: {
  service_start_at?: string | null;
  service_end_at?: string | null;
  created_at?: string | null;
  duration_minutes: number;
}): { start: string | null; end: string | null } {
  const times = displayServiceTimes(entry);
  return {
    start:
      times.start === MISSING_TIME_PLACEHOLDER || !times.start.trim()
        ? null
        : times.start,
    end:
      times.end === MISSING_TIME_PLACEHOLDER || !times.end.trim() ? null : times.end,
  };
}

export {
  GVRA_SE_TIMESHEET_TEMPLATE_MISSING,
  isGvraSeTemplateMissingError as isGvraSeTimesheetTemplateMissingError,
  resolveGvraSeTimesheetTemplatePath,
};

export type GvraSeTimesheetContactLogExtras = {
  contactLogId: string;
  inCommunity: boolean | null;
  categories: string[];
  otherDescription: string | null;
};

function inferDirect(entry: EsTimeEntryRow): boolean | null {
  if (entry.client_present === true) return true;
  if (entry.client_present === false) return false;
  const mode = (entry.delivery_mode ?? "").toLowerCase();
  if (mode === "in_person") return true;
  if (mode === "virtual" || mode === "phone") return false;
  return null;
}

export function esTimeEntriesToGvraSeTimesheetEntries(
  entries: EsTimeEntryRow[],
  contactByLogId?: Map<string, GvraSeTimesheetContactLogExtras>
): GvraSeTimesheetEntry[] {
  const sorted = [...entries].sort((a, b) => {
    const byDate = a.service_date.localeCompare(b.service_date);
    if (byDate !== 0) return byDate;
    return (a.service_start_at ?? "").localeCompare(b.service_start_at ?? "");
  });

  return sorted.map((entry) => {
    const times = gvraSeDisplayServiceTimes(entry);
    const logId =
      entry.linked_source_type === "contact_log" && entry.linked_source_id?.trim()
        ? entry.linked_source_id.trim()
        : null;
    const extras = logId ? contactByLogId?.get(logId) : undefined;

    return {
      serviceDate: entry.service_date,
      startTime: times.start || null,
      endTime: times.end || null,
      durationMinutes: entry.duration_minutes,
      inCommunity: extras?.inCommunity ?? null,
      isDirect: inferDirect(entry),
      categories: extras?.categories ?? [],
      otherDescription: extras?.otherDescription ?? null,
    };
  });
}

/**
 * Fill the official GVRA SE Time Sheet for Billable Hours (SE clients, 2027+).
 */
export async function fillGvraSeTimesheetPdfBytes(
  reportData: Record<string, unknown>
): Promise<Uint8Array> {
  if (!resolveGvraSeTimesheetTemplatePath()) {
    throw new Error(GVRA_SE_TIMESHEET_TEMPLATE_MISSING);
  }

  const entries = (reportData.entries as EsTimeEntryRow[] | undefined) ?? [];
  const contactByLogId = reportData.contactByLogId as
    | Map<string, GvraSeTimesheetContactLogExtras>
    | undefined;

  const month = String(reportData.month ?? "").slice(0, 7);
  const periodLabel =
    typeof reportData.periodLabel === "string" ? reportData.periodLabel.trim() : "";
  const datesOfService =
    periodLabel && isGvraSeDatesOfServiceLabel(periodLabel)
      ? periodLabel
      : gvraSeDatesOfServiceFromMonthKey(month);

  const input: GvraSeTimesheetFillInput = {
    participantName: String(reportData.clientName ?? "").trim() || "Participant",
    specialistName:
      typeof reportData.esName === "string" ? reportData.esName.trim() : "",
    providerName: "Joshua Tree Service Group",
    vrAuthorization:
      typeof reportData.vrAuthorization === "string"
        ? reportData.vrAuthorization.trim()
        : "",
    datesOfService,
    entries: esTimeEntriesToGvraSeTimesheetEntries(entries, contactByLogId),
    signatures: (reportData.signatures as GvraSeTimesheetFillInput["signatures"]) ?? undefined,
  };

  return fillGvraSeTimesheetPdf(input);
}

export function parseContactLogExtrasFromRow(row: {
  id: string;
  in_community?: boolean | null;
  gvra_activity_categories?: string[] | null;
  gvra_activity_other?: string | null;
}): GvraSeTimesheetContactLogExtras {
  return {
    contactLogId: row.id,
    inCommunity: row.in_community ?? null,
    categories: parseGvraSeActivityCategories(row.gvra_activity_categories ?? []),
    otherDescription: row.gvra_activity_other?.trim() || null,
  };
}
