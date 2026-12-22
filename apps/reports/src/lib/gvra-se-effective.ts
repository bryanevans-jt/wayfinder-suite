/** First service month eligible for GVRA SE 2027 forms (YYYY-MM). */
export const GVRA_SE_2027_EFFECTIVE_MONTH = "2027-01";

export const GVRA_SE_2027_MONTH_ERROR =
  "GVRA SE 2027 report types require a service month of January 2027 or later. Use SE Monthly Reports for service months before 2027-01.";

/**
 * Returns true when `month` is a valid YYYY-MM service month on or after 2027-01.
 * Invalid formats return false.
 */
export function isGvraSe2027ServiceMonth(month: string): boolean {
  const normalized = month.trim();
  if (!/^\d{4}-\d{2}$/.test(normalized)) return false;
  const mon = Number(normalized.slice(5, 7));
  if (mon < 1 || mon > 12) return false;
  return normalized >= GVRA_SE_2027_EFFECTIVE_MONTH;
}
