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
    const times = displayServiceTimes(entry);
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
  const datesOfService =
    typeof reportData.periodLabel === "string" && reportData.periodLabel.trim()
      ? reportData.periodLabel.trim()
      : month.length === 7
        ? (() => {
            const [y, m] = month.split("-").map(Number);
            const last = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
            const mm = String(m).padStart(2, "0");
            const dd = String(last).padStart(2, "0");
            return `${mm}/01/${y} - ${mm}/${dd}/${y}`;
          })()
        : "";

  const input: GvraSeTimesheetFillInput = {
    participantName: String(reportData.clientName ?? "").trim() || "Participant",
    specialistName:
      typeof reportData.esName === "string" ? reportData.esName.trim() : "",
    providerName: "Joshua Tree Service Group",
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
