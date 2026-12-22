import {
  fillGvraSeTimesheetPdf as fillOfficial,
  isGvraSeTemplateMissingError,
  type GvraSeTimesheetEntry,
  type GvraSeTimesheetFillInput,
} from "@wayfinder/gvra-se-pdf";
import {
  gvraSeDatesOfServiceFromMonthKey,
  reviewRowsToPdfEntries,
  type SeTimesheetReviewRow,
} from "@/lib/gvra-se-timesheet-autofill";

export { isGvraSeTemplateMissingError };

/**
 * Fill the official GVRA Supported Employment Time Sheet (01.2027) PDF
 * for the Reports app SE Time Sheet type.
 */
export async function fillGvraSeTimesheetPdf(
  reportData: Record<string, unknown>
): Promise<Uint8Array> {
  const rawEntries = Array.isArray(reportData.entries)
    ? (reportData.entries as Record<string, unknown>[])
    : [];

  const entries: GvraSeTimesheetEntry[] = rawEntries.length
    ? mapReportEntriesToPdf(rawEntries)
    : [];

  const input: GvraSeTimesheetFillInput = {
    participantName:
      String(reportData.clientName ?? reportData.participantName ?? "").trim() ||
      "Participant",
    specialistName:
      typeof reportData.seSpecialistName === "string"
        ? reportData.seSpecialistName.trim()
        : "",
    providerName: "Joshua Tree Service Group",
    providerInvoice:
      typeof reportData.providerInvoice === "string"
        ? reportData.providerInvoice
        : "",
    vrAuthorization:
      typeof reportData.vrAuthorization === "string"
        ? reportData.vrAuthorization
        : "",
    datesOfService: resolveDatesOfService(reportData),
    entries,
    signatures: (reportData.signatures as GvraSeTimesheetFillInput["signatures"]) ?? undefined,
    totalsOverride: resolveTotalsOverride(reportData),
  };

  return fillOfficial(input);
}

function resolveDatesOfService(reportData: Record<string, unknown>): string {
  const explicit =
    typeof reportData.datesOfService === "string" ? reportData.datesOfService.trim() : "";
  if (explicit) return explicit;
  const month = typeof reportData.month === "string" ? reportData.month.trim().slice(0, 7) : "";
  return month ? gvraSeDatesOfServiceFromMonthKey(month) : "";
}

function resolveTotalsOverride(
  reportData: Record<string, unknown>
): GvraSeTimesheetFillInput["totalsOverride"] | undefined {
  const direct =
    typeof reportData.totalDirectHours === "string"
      ? reportData.totalDirectHours
      : undefined;
  const indirect =
    typeof reportData.totalIndirectHours === "string"
      ? reportData.totalIndirectHours
      : undefined;
  const grand =
    typeof reportData.grandTotalHours === "string" ? reportData.grandTotalHours : undefined;
  if (!direct?.trim() && !indirect?.trim() && !grand?.trim()) return undefined;
  return {
    directHours: direct ?? "",
    indirectHours: indirect ?? "",
    grandTotalHours: grand ?? "",
  };
}

function mapReportEntriesToPdf(rawEntries: Record<string, unknown>[]): GvraSeTimesheetEntry[] {
  const asReview = rawEntries.map((row) => ({
    serviceDate: String(row.serviceDate ?? row.service_date ?? "").slice(0, 10),
    startTime: String(row.startTime ?? row.start_time ?? ""),
    endTime: String(row.endTime ?? row.end_time ?? ""),
    durationMinutes:
      typeof row.durationMinutes === "number"
        ? row.durationMinutes
        : typeof row.duration_minutes === "number"
          ? row.duration_minutes
          : null,
    inCommunity:
      typeof row.inCommunity === "boolean"
        ? row.inCommunity
        : typeof row.in_community === "boolean"
          ? row.in_community
          : null,
    isDirect:
      typeof row.isDirect === "boolean"
        ? row.isDirect
        : typeof row.is_direct === "boolean"
          ? row.is_direct
          : null,
    categories: Array.isArray(row.categories) ? (row.categories as string[]) : [],
    otherDescription: String(row.otherDescription ?? row.other_description ?? ""),
  })) as SeTimesheetReviewRow[];

  return reviewRowsToPdfEntries(asReview);
}
