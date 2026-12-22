import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import {
  checkIfPresent,
  drawSignatureInField,
  setTextIfPresent,
} from "./pdf-form-utils";
import {
  GVRA_SE_MONTHLY_TEMPLATE_MISSING,
  resolveGvraSeMonthlyTemplatePath,
} from "./template-paths";
import { formatSignatureDate } from "./timesheet-fields";

/**
 * Map of our report form keys → official AcroForm field names on form-b.pdf.
 * Odd official names preserved exactly.
 */
export const MONTHLY_TEXT_FIELD_MAP: Record<string, string> = {
  jobSeekerName: "SE Participants Name",
  counselorName: "Counselors Name",
  seSpecialistName: "SE Employment Specialist Name",
  seProviderName: "SE Provider Name",
  employmentGoal: "SE Participants Employment Goal",
  dateRangeCovers: "Date range report covers MMDDYear - MMDDYear",
  dateReportSubmitted: "Date report submitted",
  hoursOfCoaching: "Direct Hours",
  medicalConsiderations: "Medical & Behavioral Health Considerations",
  behavioralHealthConsiderations: "Medical & Behavioral Health Considerations",
  sensory: "Sensory",
  assistiveTechnology: "Assistive Technology/Accomodations",
  releaseOfInformation: "Disclosure/Release of Information",
  jobDevelopment: "Job Development narrative",
  ongoingSupports: "On-going supports & follow-up narrative",
  potentialBarriers: "Other potential barriers not listed above",
  extendedServices:
    "Describe how supports are transitioning from SE Provider to the Extended Support(s)",
  currentAuthNumber: "Current Authorization Number",
  remainingHours: "Remaining Hours on Authorization",
  currentSePhase: "Current SE Phase",
  indirectHours: "Indirect Hours",
  totalBillableHours: "Total Billable Hours",
  learningStyle: "On-the-job supports/learning style description",
  selfAdvocacy: "Self-Advocacy",
  barriersPlan: "Plan or strategies to assist with barriers",
  extendedProvider: "Name of Extended Service Provider/Person",
  expirationId: "Expiration date of ID, Driver's License, Visa",
};

const MODEL_CHECKBOXES: Record<string, string> = {
  traditional: "Traditional",
  ips: "IPS",
  customized: "Customized",
};

export type GvraSeMonthlyFillInput = {
  /** Raw report field bag from the Reports app form. */
  reportData: Record<string, unknown>;
  /** Completer name (editable); also written to ES Typed Name. */
  specialistName: string;
  /** Optional ES signature data URL from Review & Sign. */
  signatureDataUrl?: string | null;
  /** ISO/date when the ES signature was captured. */
  signatureSignedAt?: string | null;
};

function asString(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function applyModelCheckboxes(
  form: ReturnType<PDFDocument["getForm"]>,
  modelRaw: unknown
): void {
  const text = asString(modelRaw).toLowerCase();
  if (!text) return;
  if (text.includes("traditional")) checkIfPresent(form, MODEL_CHECKBOXES.traditional!, true);
  if (/\bips\b/.test(text)) checkIfPresent(form, MODEL_CHECKBOXES.ips!, true);
  if (text.includes("custom")) checkIfPresent(form, MODEL_CHECKBOXES.customized!, true);
}

/**
 * Fill the official GVRA SE Monthly Progress Report 2027 PDF.
 * Leaves the form unflattened.
 */
export async function fillGvraSeMonthly2027Pdf(
  input: GvraSeMonthlyFillInput
): Promise<Uint8Array> {
  const templatePath = resolveGvraSeMonthlyTemplatePath();
  if (!templatePath) {
    throw new Error(GVRA_SE_MONTHLY_TEMPLATE_MISSING);
  }

  const bytes = readFileSync(templatePath);
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const form = doc.getForm();

  const data = input.reportData;
  applyModelCheckboxes(form, data.model);

  const medicalCombined = [
    asString(data.medicalConsiderations),
    asString(data.behavioralHealthConsiderations),
  ]
    .filter(Boolean)
    .join("\n\n");

  for (const [key, fieldName] of Object.entries(MONTHLY_TEXT_FIELD_MAP)) {
    if (
      key === "medicalConsiderations" ||
      key === "behavioralHealthConsiderations"
    ) {
      continue;
    }
    const value = asString(data[key]);
    if (!value) continue;
    setTextIfPresent(form, fieldName, value);
  }
  if (medicalCombined) {
    setTextIfPresent(
      form,
      "Medical & Behavioral Health Considerations",
      medicalCombined
    );
  }

  setTextIfPresent(form, "SE Employment Specialist Name", input.specialistName);
  setTextIfPresent(form, "ES Typed Name", input.specialistName);
  setTextIfPresent(
    form,
    "Date",
    formatSignatureDate(input.signatureSignedAt) ||
      asString(data.dateReportSubmitted)
  );

  if (input.signatureDataUrl) {
    for (const page of doc.getPages()) {
      await drawSignatureInField(
        doc,
        page,
        "ES Signature_es_:signatureblock",
        input.signatureDataUrl
      );
    }
  }

  return doc.save({ updateFieldAppearances: false });
}
