import {
  formatHoursFromMinutes,
  type GvraSeTimesheetEntry,
} from "@wayfinder/gvra-se-pdf/fields";
import { displayServiceTimes } from "@wayfinder/supabase/es-time-tracking";
import { parseGvraSeActivityCategories } from "@wayfinder/supabase/gvra-se-activity";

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

export type SeTimesheetSourceEntry = {
  service_date: string;
  duration_minutes: number;
  service_start_at?: string | null;
  service_end_at?: string | null;
  created_at?: string | null;
  client_present?: boolean | null;
  delivery_mode?: string | null;
  linked_source_type?: string | null;
  linked_source_id?: string | null;
};

export type GvraSeTimesheetContactLogExtras = {
  contactLogId: string;
  inCommunity: boolean | null;
  categories: string[];
  otherDescription: string | null;
};

export type SeTimesheetReviewRow = {
  serviceDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: number | null;
  inCommunity: boolean | null;
  isDirect: boolean | null;
  categories: string[];
  otherDescription: string;
};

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

/**
 * Same direct/indirect rule used for GVRA SE timesheet billed rows:
 * client_present true → direct; false → indirect; else fall back to delivery_mode
 * (in_person → direct; virtual/phone → indirect); otherwise unclassified (null).
 */
export function inferDirectFromPresenceAndDelivery(entry: {
  client_present?: boolean | null;
  delivery_mode?: string | null;
}): boolean | null {
  if (entry.client_present === true) return true;
  if (entry.client_present === false) return false;
  const mode = (entry.delivery_mode ?? "").toLowerCase();
  if (mode === "in_person") return true;
  if (mode === "virtual" || mode === "phone") return false;
  return null;
}

function inferDirect(entry: SeTimesheetSourceEntry): boolean | null {
  return inferDirectFromPresenceAndDelivery(entry);
}

export function sourceEntriesToReviewRows(
  entries: SeTimesheetSourceEntry[],
  contactByLogId?: Map<string, GvraSeTimesheetContactLogExtras>
): SeTimesheetReviewRow[] {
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
      startTime: times.start ?? "",
      endTime: times.end ?? "",
      durationMinutes: Number.isFinite(entry.duration_minutes)
        ? entry.duration_minutes
        : null,
      inCommunity: extras?.inCommunity ?? null,
      isDirect: inferDirect(entry),
      categories: extras?.categories ?? [],
      otherDescription: extras?.otherDescription ?? "",
    };
  });
}

export function reviewRowsToPdfEntries(rows: SeTimesheetReviewRow[]): GvraSeTimesheetEntry[] {
  return rows.map((row) => ({
    serviceDate: row.serviceDate,
    startTime: row.startTime.trim() || null,
    endTime: row.endTime.trim() || null,
    durationMinutes: row.durationMinutes,
    inCommunity: row.inCommunity,
    isDirect: row.isDirect,
    categories: row.categories,
    otherDescription: row.otherDescription.trim() || null,
  }));
}

export type SeTimesheetTotals = {
  directMinutes: number;
  indirectMinutes: number;
  grandMinutes: number;
  directHours: string;
  indirectHours: string;
  grandTotalHours: string;
};

export function computeSeTimesheetTotals(
  rows: Pick<SeTimesheetReviewRow, "durationMinutes" | "isDirect">[]
): SeTimesheetTotals {
  let directMinutes = 0;
  let indirectMinutes = 0;
  let grandMinutes = 0;

  for (const row of rows) {
    const minutes = row.durationMinutes;
    if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) continue;
    grandMinutes += minutes;
    if (row.isDirect === true) directMinutes += minutes;
    else if (row.isDirect === false) indirectMinutes += minutes;
  }

  return {
    directMinutes,
    indirectMinutes,
    grandMinutes,
    directHours: formatHoursFromMinutes(directMinutes),
    indirectHours: formatHoursFromMinutes(indirectMinutes),
    grandTotalHours: formatHoursFromMinutes(grandMinutes),
  };
}