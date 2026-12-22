/** Locked SE provider on all GVRA SE monthly forms (Bryan requirement). */
export const GVRA_SE_LOCKED_PROVIDER_NAME = "Joshua Tree Service Group";

export const SE_MONTHLY_2027_RECALL_EXCLUDE = [
  "jobDevelopment",
  "month",
  "dateRangeCovers",
  "dateReportSubmitted",
  "hoursOfCoaching",
  "directHours",
  "indirectHours",
  "totalBillableHours",
  "seSpecialistName",
  "jobSeekerName",
] as const;

export const SE_MONTHLY_2027_MODEL_OPTIONS = [
  "Traditional",
  "IPS",
  "Customized Supported Employment",
] as const;

export function modelOptionIsChecked(modelRaw: unknown, option: string): boolean {
  const text = String(modelRaw ?? "").toLowerCase();
  if (!text) return false;
  if (option === "Traditional") return text.includes("traditional");
  if (option === "IPS") return /\bips\b/.test(text);
  if (option === "Customized Supported Employment") return text.includes("custom");
  return false;
}

export function isClientNameFieldEditable(fieldName: string): boolean {
  return fieldName === "jobSeekerName";
}

export function isProviderNameFieldLocked(fieldName: string): boolean {
  return fieldName === "seProviderName";
}