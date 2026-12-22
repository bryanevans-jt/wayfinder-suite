/**
 * JTSG Vocational Monthly Report — Service Provided dropdown options and mapping.
 * Exact labels required by Bryan (Dec 22, 2026).
 */

export const JTSG_VMR_SERVICE_PROVIDED_OPTIONS = [
  "Individual Job Placement",
  "Workplace Readiness Training",
  "Job Coaching",
] as const;

export type JtsgVmrServiceProvided = (typeof JTSG_VMR_SERVICE_PROVIDED_OPTIONS)[number];

/**
 * Map a Wayfinder service name or a recalled/saved abbreviation onto a dropdown
 * option. Returns "" when the value is missing or not one of the three services
 * (Supported Employment, CSE, PTS Job Prep/Placement, etc. stay unselected).
 */
export function mapToJtsgVmrServiceProvided(
  raw: string | null | undefined
): JtsgVmrServiceProvided | "" {
  const text = (raw ?? "").trim().toLowerCase();
  if (!text) return "";

  if (
    text === "ijp" ||
    /\bindividual job placement\b/.test(text) ||
    /\bijp\b/.test(text)
  ) {
    return "Individual Job Placement";
  }

  if (
    text === "wrt" ||
    /\bworkplace readiness\b/.test(text) ||
    /\bwork readiness\b/.test(text)
  ) {
    return "Workplace Readiness Training";
  }

  if (/\bjob coaching\b/.test(text)) {
    return "Job Coaching";
  }

  return "";
}

export function isJtsgVmrServiceProvidedOption(
  value: string | null | undefined
): value is JtsgVmrServiceProvided {
  return (JTSG_VMR_SERVICE_PROVIDED_OPTIONS as readonly string[]).includes(
    (value ?? "").trim()
  );
}
