import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  PDFString,
  type PDFPage,
} from "pdf-lib";

/** Quietly set a text field when present. */
export function setTextIfPresent(
  form: ReturnType<PDFDocument["getForm"]>,
  name: string,
  value: string | null | undefined
): void {
  const text = (value ?? "").toString();
  if (!text) return;
  try {
    const field = form.getTextField(name);
    field.setText(text.slice(0, 5000));
  } catch {
    // Field absent or wrong type — leave blank.
  }
}

export function checkIfPresent(
  form: ReturnType<PDFDocument["getForm"]>,
  name: string,
  on: boolean
): void {
  if (!on) return;
  try {
    form.getCheckBox(name).check();
  } catch {
    // ignore
  }
}

export function selectRadioIfPresent(
  form: ReturnType<PDFDocument["getForm"]>,
  name: string,
  preferYes: boolean | null
): void {
  if (preferYes == null) return;
  try {
    const group = form.getRadioGroup(name);
    const options = group.getOptions();
    if (!options.length) return;
    const yes = options.find((o) => /yes/i.test(o));
    const no = options.find((o) => /no/i.test(o));
    const pick = preferYes ? yes ?? options[0] : no ?? options[options.length - 1];
    if (pick) group.select(pick);
  } catch {
    // ignore
  }
}

export function getWidgetRectangle(
  form: ReturnType<PDFDocument["getForm"]>,
  name: string
): { x: number; y: number; width: number; height: number } | null {
  try {
    const field = form.getField(name);
    const widgets = field.acroField.getWidgets();
    if (!widgets.length) return null;
    return widgets[0]!.getRectangle();
  } catch {
    return null;
  }
}

function decodeFieldName(dict: PDFDict): string | null {
  const t = dict.get(PDFName.of("T"));
  if (t instanceof PDFString) return t.decodeText();
  if (
    t &&
    typeof (t as unknown as { decodeText?: () => string }).decodeText ===
      "function"
  ) {
    return (t as unknown as { decodeText: () => string }).decodeText();
  }
  return null;
}

function ensureInFieldsArray(fieldsArray: PDFArray, ref: PDFRef): void {
  for (let i = 0; i < fieldsArray.size(); i++) {
    const existing = fieldsArray.get(i);
    if (existing instanceof PDFRef && existing.toString() === ref.toString()) {
      return;
    }
  }
  fieldsArray.push(ref);
}

/**
 * After copyPages, widgets land on the new page but are not registered in
 * AcroForm /Fields. Rename mapped fields and register them so pdf-lib can fill
 * them. Unmapped shared headers (Provider Name, etc.) stay page-local only.
 *
 * Handles both terminal widgets (/T on the annot) and parented widgets
 * (radios/checkboxes with /Parent).
 */
export function isolateCopiedPageFields(
  doc: PDFDocument,
  pageIndex: number,
  rename: (oldName: string) => string | null
): void {
  const page = doc.getPages()[pageIndex];
  if (!page) return;
  const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
  if (!annots) return;

  const context = doc.context;
  const acroForm = doc.getForm().acroForm.dict;
  let fieldsArray = acroForm.lookup(PDFName.of("Fields"), PDFArray);
  if (!(fieldsArray instanceof PDFArray)) {
    fieldsArray = context.obj([]);
    acroForm.set(PDFName.of("Fields"), fieldsArray);
  }

  // Parent field dicts already cloned by copyPages — rename each once.
  const renamedParents = new Set<string>();

  for (let i = 0; i < annots.size(); i++) {
    const annotRef = annots.get(i);
    if (!(annotRef instanceof PDFRef)) continue;
    const annot = context.lookup(annotRef);
    if (!(annot instanceof PDFDict)) continue;

    const parentRef = annot.get(PDFName.of("Parent"));
    if (parentRef instanceof PDFRef) {
      const parentKey = parentRef.toString();
      if (renamedParents.has(parentKey)) continue;
      renamedParents.add(parentKey);

      const parent = context.lookup(parentRef);
      if (!(parent instanceof PDFDict)) continue;
      const oldName = decodeFieldName(parent);
      if (!oldName) continue;
      const newName = rename(oldName);
      if (!newName || newName === oldName) continue;

      parent.set(PDFName.of("T"), PDFString.of(newName));
      ensureInFieldsArray(fieldsArray, parentRef);
      continue;
    }

    // Terminal field: /T lives on the widget itself.
    const oldName = decodeFieldName(annot);
    if (!oldName) continue;
    const newName = rename(oldName);
    if (!newName || newName === oldName) continue;

    annot.set(PDFName.of("T"), PDFString.of(newName));
    ensureInFieldsArray(fieldsArray, annotRef);
  }

  // pdf-lib caches the PDFForm instance; clear so renamed fields are visible.
  (doc as { form?: unknown }).form = undefined;
}

export function pageNumberFieldsForIndex(pageIndex0: number): {
  page: string;
  total: string;
} {
  const n = pageIndex0 + 1;
  return { page: `Page Number_${n}`, total: `Total Pages_${n}` };
}

/** Draw a signature image into a named field's widget box (does not stamp a time). */
export async function drawSignatureInField(
  doc: PDFDocument,
  page: PDFPage,
  fieldName: string,
  signatureDataUrl: string | null | undefined
): Promise<void> {
  if (!signatureDataUrl?.startsWith("data:image/")) return;
  const rect = getWidgetRectangle(doc.getForm(), fieldName);
  if (!rect) return;
  const match = /^data:(image\/\w+);base64,(.+)$/.exec(signatureDataUrl);
  if (!match) return;
  const mime = match[1]!.toLowerCase();
  const bytes = Uint8Array.from(Buffer.from(match[2]!, "base64"));
  if (bytes.byteLength < 8) return;

  const image = mime.includes("png")
    ? await doc.embedPng(bytes)
    : await doc.embedJpg(bytes);

  // Expand vertical box slightly — signature widgets are short text fields.
  const boxH = Math.max(rect.height, 28);
  const boxY = rect.y - (boxH - rect.height) / 2;
  const scale = Math.min(rect.width / image.width, boxH / image.height, 1);
  const drawW = image.width * scale;
  const drawH = image.height * scale;
  page.drawImage(image, {
    x: rect.x + (rect.width - drawW) / 2,
    y: boxY + (boxH - drawH) / 2,
    width: drawW,
    height: drawH,
  });

  // Clear any placeholder text in the Adobe Sign field.
  try {
    doc.getForm().getTextField(fieldName).setText("");
  } catch {
    // ignore
  }
}
