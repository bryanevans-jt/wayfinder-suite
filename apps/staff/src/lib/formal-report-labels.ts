export const FORMAL_REPORT_LABELS: Record<string, string> = {
  seMonthly2027: "GVRA SE Monthly Report 2027",
  seMonthly: "SE Monthly Report",
  seTimeSheet: "SE Time Sheet",
  vpr: "Vocational Progress Report",
  jtsgvmr: "JTSG Vocational Monthly Report",
  evf: "Employment Verification Form",
  jtsgtsvs: "JTSG Time Sheet",
  ijp_attestation: "IJP Client Attestation",
};

export function formalReportLabel(slug: string): string {
  return FORMAL_REPORT_LABELS[slug] ?? slug;
}
