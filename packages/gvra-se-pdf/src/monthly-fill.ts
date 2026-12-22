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
import {
  MONTHLY_BARRIER_CHECKBOXES,
  MONTHLY_EMPLOYER_ENGAGEMENT_ROW_COUNT,
  MONTHLY_LEARNING_STYLE_CHECKBOXES,
  MONTHLY_MODEL_CHECKBOXES,
  type EmployerEngagementColumn,
  employerEngagementPdfFieldName,
  formatMonthlyReportDate,
  responsiblePersonFormKey,
  responsiblePersonPdfFieldName,
} from "./monthly-fields";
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

const DATE_TEXT_KEYS = new Set(["dateRangeCovers", "dateReportSubmitted"]);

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
  if (text.includes("traditional")) {
    checkIfPresent(form, MONTHLY_MODEL_CHECKBOXES.traditional!, true);
  }
  if (/\bips\b/.test(text)) checkIfPresent(form, MONTHLY_MODEL_CHECKBOXES.ips!, true);
  if (text.includes("custom")) {
    checkIfPresent(form, MONTHLY_MODEL_CHECKBOXES.customized!, true);
  }
}

function applyCheckboxMap(
  form: ReturnType<PDFDocument["getForm"]>,
  map: Record<string, string>,
  data: Record<string, unknown>
): void {
  for (const [key, pdfName] of Object.entries(map)) {
    const raw = data[key];
    const on =
      raw === true ||
      raw === "true" ||
      raw === "on" ||
      (typeof raw === "string" && raw.toLowerCase() === "yes");
    checkIfPresent(form, pdfName, on);
  }
}

function applyEmployerEngagementRows(
  form: ReturnType<PDFDocument["getForm"]>,
  data: Record<string, unknown>
): void {
  const columns: EmployerEngagementColumn[] = [
    "date",
    "business",
    "contactType",
    "contactPerson",
    "infoLearned",
    "participantInvolvement",
    "nextSteps",
  ];
  for (let row = 1; row <= MONTHLY_EMPLOYER_ENGAGEMENT_ROW_COUNT; row++) {
    for (const col of columns) {
      const pdfName = employerEngagementPdfFieldName(row, col);
      if (!pdfName) continue;
      const suffix = col.charAt(0).toUpperCase() + col.slice(1);
      const key = `eeRow${row}${suffix}`;
      let value = asString(data[key]);
      if (col === "date" && value) {
        value = formatMonthlyReportDate(value) || value;
      }
      if (value) setTextIfPresent(form, pdfName, value);
    }
  }
}

function applyResponsiblePersons(
  form: ReturnType<PDFDocument["getForm"]>,
  data: Record<string, unknown>
): void {
  for (let i = 1; i <= 10; i++) {
    const pdfName = responsiblePersonPdfFieldName(i);
    if (!pdfName) continue;
    const value = asString(data[responsiblePersonFormKey(i)]);
    if (value) setTextIfPresent(form, pdfName, value);
  }
}

function formatTextFieldValue(key: string, value: string): string {
  if (!value) return "";
  if (key === "dateReportSubmitted") {
    return formatMonthlyReportDate(value) || value;
  }
  if (key === "dateRangeCovers") return value;
  return value;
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
  applyCheckboxMap(form, MONTHLY_LEARNING_STYLE_CHECKBOXES, data);
  applyCheckboxMap(form, MONTHLY_BARRIER_CHECKBOXES, data);
  applyEmployerEngagementRows(form, data);
  applyResponsiblePersons(form, data);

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
    let value = asString(data[key]);
    if (DATE_TEXT_KEYS.has(key)) {
      value = formatTextFieldValue(key, value);
    }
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
  const signedOrSubmitted =
    formatSignatureDate(input.signatureSignedAt) ||
    formatMonthlyReportDate(asString(data.dateReportSubmitted));
  if (signedOrSubmitted) setTextIfPresent(form, "Date", signedOrSubmitted);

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
