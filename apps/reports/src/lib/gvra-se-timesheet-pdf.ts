import {
  fillGvraSeTimesheetPdf as fillOfficial,
  isGvraSeTemplateMissingError,
  type GvraSeTimesheetEntry,
  type GvraSeTimesheetFillInput,
} from "@wayfinder/gvra-se-pdf";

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

  const entries: GvraSeTimesheetEntry[] = rawEntries.map((row) => ({
    serviceDate: String(row.serviceDate ?? row.service_date ?? "").slice(0, 10),
    startTime: (row.startTime ?? row.start_time ?? null) as string | null,
    endTime: (row.endTime ?? row.end_time ?? null) as string | null,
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
    categories: Array.isArray(row.categories)
      ? (row.categories as string[])
      : [],
    otherDescription:
      typeof row.otherDescription === "string"
        ? row.otherDescription
        : typeof row.other_description === "string"
          ? row.other_description
          : null,
  }));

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
    datesOfService:
      typeof reportData.datesOfService === "string"
        ? reportData.datesOfService
        : typeof reportData.month === "string"
          ? String(reportData.month)
          : "",
    entries,
    signatures: (reportData.signatures as GvraSeTimesheetFillInput["signatures"]) ?? undefined,
  };

  return fillOfficial(input);
}
