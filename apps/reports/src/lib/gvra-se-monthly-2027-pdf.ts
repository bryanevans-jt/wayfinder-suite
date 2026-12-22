import {
  fillGvraSeMonthly2027Pdf as fillOfficial,
  isGvraSeTemplateMissingError,
} from "@wayfinder/gvra-se-pdf";

export { isGvraSeTemplateMissingError };

/**
 * Fill the official GVRA SE Monthly Progress Report (01.2027) PDF.
 */
export async function fillGvraSeMonthly2027Pdf(
  reportData: Record<string, unknown>,
  typedEsName: string,
  signatureData: string
): Promise<Uint8Array> {
  return fillOfficial({
    reportData,
    specialistName: typedEsName.trim(),
    signatureDataUrl: signatureData || null,
    signatureSignedAt:
      typeof reportData.dateReportSubmitted === "string"
        ? reportData.dateReportSubmitted
        : new Date().toISOString(),
  });
}
