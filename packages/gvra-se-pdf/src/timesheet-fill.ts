import { readFileSync } from "node:fs";
import { PDFDocument, PDFName, PDFArray } from "pdf-lib";
import {
  checkIfPresent,
  drawSignatureInField,
  isolateCopiedPageFields,
  selectRadioIfPresent,
  setTextIfPresent,
} from "./pdf-form-utils";
import {
  GVRA_SE_TIMESHEET_TEMPLATE_MISSING,
  resolveGvraSeTimesheetTemplatePath,
} from "./template-paths";
import {
  TIMESHEET_BASE_ROW_CAPACITY,
  TIMESHEET_OVERFLOW_TEMPLATE_PAGE_INDEX,
  activityCheckboxName,
  buildPage6RenameMap,
  dateFieldName,
  directCheckboxName,
  endTimeFieldName,
  formatDisplayDate,
  formatHoursFromMinutes,
  formatSignatureDate,
  inCommunityFieldName,
  indirectCheckboxName,
  otherDescriptionFieldCandidates,
  overflowAbsoluteRow,
  overflowPageCountForEntries,
  startTimeFieldName,
  totalHoursFieldName,
  PAGE6_TEMPLATE_ROWS,
} from "./timesheet-fields";

export type GvraSeTimesheetEntry = {
  /** Service date YYYY-MM-DD */
  serviceDate: string;
  startTime?: string | null;
  endTime?: string | null;
  /** Duration minutes (preferred for hours column). */
  durationMinutes?: number | null;
  /** In Community yes/no; null/undefined leaves unchecked. */
  inCommunity?: boolean | null;
  /** True → Direct; false → Indirect; null → leave both unchecked. */
  isDirect?: boolean | null;
  /** GVRA activity category slugs. */
  categories?: string[] | null;
  otherDescription?: string | null;
};

export type GvraSeTimesheetFillInput = {
  participantName: string;
  /** Currently assigned specialist; blank when none. */
  specialistName?: string | null;
  providerName?: string | null;
  providerInvoice?: string | null;
  vrAuthorization?: string | null;
  /** e.g. "01/01/2027 - 01/31/2027" */
  datesOfService?: string | null;
  entries: GvraSeTimesheetEntry[];
  signatures?: {
    participantDataUrl?: string | null;
    participantSignedAt?: string | null;
    guardianDataUrl?: string | null;
    guardianSignedAt?: string | null;
    specialistDataUrl?: string | null;
    specialistSignedAt?: string | null;
  };
  /** When set, overrides auto-calculated footer totals (review-step edits). */
  totalsOverride?: {
    directHours?: string | null;
    indirectHours?: string | null;
    grandTotalHours?: string | null;
  };
};

function fillHeader(
  form: ReturnType<PDFDocument["getForm"]>,
  input: GvraSeTimesheetFillInput
): void {
  setTextIfPresent(form, "Participant Name", input.participantName);
  setTextIfPresent(form, "SE Employment Specialist Name", input.specialistName ?? "");
  setTextIfPresent(form, "Provider Name", input.providerName ?? "Joshua Tree Service Group");
  setTextIfPresent(form, "Provider Invoice", input.providerInvoice ?? "");
  setTextIfPresent(form, "VR Authorization", input.vrAuthorization ?? "");
  setTextIfPresent(form, "Dates of Service", input.datesOfService ?? "");
}

function fillRow(
  form: ReturnType<PDFDocument["getForm"]>,
  row: number,
  entry: GvraSeTimesheetEntry
): void {
  setTextIfPresent(form, dateFieldName(row), formatDisplayDate(entry.serviceDate));
  setTextIfPresent(form, startTimeFieldName(row), entry.startTime ?? "");
  setTextIfPresent(form, endTimeFieldName(row), entry.endTime ?? "");

  const minutes = entry.durationMinutes;
  if (minutes != null && Number.isFinite(minutes)) {
    setTextIfPresent(form, totalHoursFieldName(row), formatHoursFromMinutes(minutes));
  }

  const icField = inCommunityFieldName(row);
  if (icField && entry.inCommunity != null) {
    selectRadioIfPresent(form, icField, entry.inCommunity);
  }

  if (entry.isDirect === true) {
    checkIfPresent(form, directCheckboxName(row), true);
  } else if (entry.isDirect === false) {
    checkIfPresent(form, indirectCheckboxName(row), true);
  }

  for (const slug of entry.categories ?? []) {
    const name = activityCheckboxName(slug, row);
    if (name) checkIfPresent(form, name, true);
  }

  if (entry.otherDescription?.trim()) {
    for (const cand of otherDescriptionFieldCandidates(row)) {
      try {
        form.getTextField(cand).setText(entry.otherDescription.trim().slice(0, 500));
        break;
      } catch {
        // try next casing variant
      }
    }
    // Overflow rows use Other Description_${row} after rename.
    setTextIfPresent(form, `Other Description_${row}`, entry.otherDescription.trim());
  }
}

function sumMinutes(
  entries: GvraSeTimesheetEntry[],
  predicate: (e: GvraSeTimesheetEntry) => boolean
): number {
  let total = 0;
  for (const e of entries) {
    if (!predicate(e)) continue;
    const m = e.durationMinutes;
    if (m != null && Number.isFinite(m)) total += m;
  }
  return total;
}

function fillTotals(
  form: ReturnType<PDFDocument["getForm"]>,
  entries: GvraSeTimesheetEntry[],
  override?: GvraSeTimesheetFillInput["totalsOverride"]
): void {
  const directMin = sumMinutes(entries, (e) => e.isDirect === true);
  const indirectMin = sumMinutes(entries, (e) => e.isDirect === false);
  const allMin = sumMinutes(entries, () => true);

  const directText =
    override?.directHours?.trim() ||
    formatHoursFromMinutes(directMin);
  const indirectText =
    override?.indirectHours?.trim() ||
    formatHoursFromMinutes(indirectMin);
  const grandText =
    override?.grandTotalHours?.trim() ||
    formatHoursFromMinutes(allMin);

  setTextIfPresent(form, "Total Direct Hours", directText);
  setTextIfPresent(form, "Total Indirect Hours", indirectText);
  setTextIfPresent(form, "Grand Total of Hours", grandText);
}

function fillPageNumbers(doc: PDFDocument): void {
  const form = doc.getForm();
  const total = doc.getPageCount();
  const totalStr = String(total);

  // Official pages 1..7 use Page Number_N / Total Pages_N.
  for (let i = 1; i <= 7; i++) {
    setTextIfPresent(form, `Page Number_${i}`, String(i));
    setTextIfPresent(form, `Total Pages_${i}`, totalStr);
  }

  // Overflow copies: Page Number_ovK / Total Pages_ovK — page index = 6 + K
  // (inserted after original page 6, before last page).
  const overflowCount = total - 7;
  for (let k = 1; k <= overflowCount; k++) {
    const pageNum = 6 + k; // after page 6
    setTextIfPresent(form, `Page Number_ov${k}`, String(pageNum));
    setTextIfPresent(form, `Total Pages_ov${k}`, totalStr);
  }

  // Last page (signatures) is always the final page index.
  if (total > 7) {
    setTextIfPresent(form, "Page Number_7", String(total));
    setTextIfPresent(form, "Total Pages_7", totalStr);
  }
}

async function insertOverflowPages(doc: PDFDocument, overflowCount: number): Promise<void> {
  if (overflowCount <= 0) return;

  // Insert copies of page 6 (index 5) after page 6 and before the last page.
  // Work from a fresh load of the same PDF so we clone page content cleanly.
  const templatePath = resolveGvraSeTimesheetTemplatePath();
  if (!templatePath) throw new Error(GVRA_SE_TIMESHEET_TEMPLATE_MISSING);
  const donor = await PDFDocument.load(readFileSync(templatePath), {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  for (let copyIndex = 0; copyIndex < overflowCount; copyIndex++) {
    const [copiedPage] = await doc.copyPages(donor, [
      TIMESHEET_OVERFLOW_TEMPLATE_PAGE_INDEX,
    ]);
    // Insert before last page: after current (6 + copyIndex) pages from the start.
    // Original: [0,1,2,3,4,5,6] — insert at index 6, then 7, ...
    const insertAt = TIMESHEET_OVERFLOW_TEMPLATE_PAGE_INDEX + 1 + copyIndex;
    doc.insertPage(insertAt, copiedPage);

    const renameMap = buildPage6RenameMap(copyIndex);
    isolateCopiedPageFields(doc, insertAt, (oldName) => renameMap.get(oldName) ?? null);

    // Also ensure header widgets on the copied page that share names stay shared
    // (Provider Name etc.) — isolateCopiedPageFields only renames mapped names.
  }
}

function fillEntryRows(
  form: ReturnType<PDFDocument["getForm"]>,
  entries: GvraSeTimesheetEntry[]
): void {
  const base = entries.slice(0, TIMESHEET_BASE_ROW_CAPACITY);
  base.forEach((entry, i) => fillRow(form, i + 1, entry));

  const overflow = entries.slice(TIMESHEET_BASE_ROW_CAPACITY);
  if (!overflow.length) return;

  const pageCount = overflowPageCountForEntries(entries.length);
  for (let copyIndex = 0; copyIndex < pageCount; copyIndex++) {
    for (let slot = 0; slot < PAGE6_TEMPLATE_ROWS.length; slot++) {
      const entry = overflow[copyIndex * PAGE6_TEMPLATE_ROWS.length + slot];
      if (!entry) break;
      const row = overflowAbsoluteRow(copyIndex, slot);
      fillRow(form, row, entry);
    }
  }
}

async function fillSignatures(
  doc: PDFDocument,
  input: GvraSeTimesheetFillInput
): Promise<void> {
  const sigs = input.signatures;
  if (!sigs) return;
  const form = doc.getForm();
  const lastPage = doc.getPages()[doc.getPageCount() - 1]!;

  // Participant
  await drawSignatureInField(
    doc,
    lastPage,
    "Signature4_es_:signer:signatureblock",
    sigs.participantDataUrl
  );
  setTextIfPresent(
    form,
    "Participant Signature Date",
    formatSignatureDate(sigs.participantSignedAt)
  );

  // Guardian (optional)
  if (sigs.guardianDataUrl) {
    await drawSignatureInField(
      doc,
      lastPage,
      "Signature5_es_:signer:signature",
      sigs.guardianDataUrl
    );
    setTextIfPresent(
      form,
      "Auth Rep or Guardian Signature Date",
      formatSignatureDate(sigs.guardianSignedAt)
    );
  }

  // Employment specialist
  if (sigs.specialistDataUrl) {
    await drawSignatureInField(
      doc,
      lastPage,
      "Signature6_es_:signer:signature",
      sigs.specialistDataUrl
    );
  }
  setTextIfPresent(
    form,
    "Employment Specialist Signature Date",
    formatSignatureDate(sigs.specialistSignedAt)
  );
}

/**
 * Fill the official GVRA SE Time Sheet PDF. Leaves the form unflattened so
 * AcroForm annotations stay valid (avoids dangling XRef warnings).
 */
export async function fillGvraSeTimesheetPdf(
  input: GvraSeTimesheetFillInput
): Promise<Uint8Array> {
  const templatePath = resolveGvraSeTimesheetTemplatePath();
  if (!templatePath) {
    throw new Error(GVRA_SE_TIMESHEET_TEMPLATE_MISSING);
  }

  const bytes = readFileSync(templatePath);
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const overflowCount = overflowPageCountForEntries(input.entries.length);
  await insertOverflowPages(doc, overflowCount);

  const form = doc.getForm();
  // Avoid appearance-stream quirks on some viewers when values change.
  try {
    form.updateFieldAppearances();
  } catch {
    // Some rich-text / Adobe Sign fields throw — safe to continue.
  }

  fillHeader(form, input);
  fillEntryRows(form, input.entries);
  fillTotals(form, input.entries, input.totalsOverride);
  fillPageNumbers(doc);
  await fillSignatures(doc, input);

  // Do NOT flatten — keeps AcroForm catalog consistent.
  return doc.save({ updateFieldAppearances: false });
}

/** Pure helper exported for tests. */
export function planTimesheetPagination(entryCount: number): {
  overflowPages: number;
  totalPages: number;
} {
  const overflowPages = overflowPageCountForEntries(entryCount);
  return { overflowPages, totalPages: 7 + overflowPages };
}

/** Ensure Annots array exists after page ops (defensive). */
export function ensurePageAnnots(doc: PDFDocument, pageIndex: number): void {
  const page = doc.getPages()[pageIndex];
  if (!page) return;
  if (!page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)) {
    page.node.set(PDFName.of("Annots"), doc.context.obj([]));
  }
}
