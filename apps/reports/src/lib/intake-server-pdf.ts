import { Readable } from 'stream';
import { google } from 'googleapis';
import { PDFDocument } from 'pdf-lib';
import type { getGoogleAuth } from './google';

const DOC_MIME: Record<string, string> = {
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

type Drive = ReturnType<typeof google.drive>;

async function convertOfficeDocToPdf(
  drive: Drive,
  buffer: Buffer,
  ext: string,
  folderId: string
): Promise<Uint8Array> {
  const mimeType = DOC_MIME[ext];
  if (!mimeType) throw new Error(`Unsupported Word format: .${ext}`);

  const created = await drive.files.create({
    supportsAllDrives: true,
    requestBody: {
      name: `[TEMP] intake-convert-${Date.now()}`,
      parents: [folderId],
      mimeType: 'application/vnd.google-apps.document',
    },
    media: {
      mimeType,
      body: Readable.from(buffer),
    },
    fields: 'id',
  });
  const fileId = created.data.id;
  if (!fileId) throw new Error('Failed to create temporary Google Doc for conversion.');

  try {
    const pdfRes = await drive.files.export(
      { fileId, mimeType: 'application/pdf' } as { fileId: string; mimeType: string },
      { responseType: 'arraybuffer' }
    );
    return new Uint8Array(pdfRes.data as ArrayBuffer);
  } finally {
    try {
      await drive.files.delete({ supportsAllDrives: true, fileId });
    } catch {
      // best-effort cleanup
    }
  }
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 36;

async function imageBufferToPdfPage(
  pdfDoc: PDFDocument,
  buffer: Buffer,
  ext: string
): Promise<void> {
  let image;
  if (ext === 'png') {
    image = await pdfDoc.embedPng(buffer);
  } else {
    image = await pdfDoc.embedJpg(buffer);
  }
  const maxW = PAGE_WIDTH - MARGIN * 2;
  const maxH = PAGE_HEIGHT - MARGIN * 2;
  const scale = Math.min(maxW / image.width, maxH / image.height, 1);
  const w = image.width * scale;
  const h = image.height * scale;
  const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  page.drawImage(image, {
    x: (PAGE_WIDTH - w) / 2,
    y: (PAGE_HEIGHT - h) / 2,
    width: w,
    height: h,
  });
}

/**
 * Build a single PDF from a client-premerged PDF (optional), Word docs (via Drive),
 * and any leftover image/PDF files sent as a fallback.
 */
export async function buildFinalIntakePdf(
  auth: Awaited<ReturnType<typeof getGoogleAuth>>,
  options: {
    folderId: string;
    mergedPdfBuffer?: Buffer | null;
    docFiles: { buffer: Buffer; ext: string; name: string }[];
    extraFiles?: { buffer: Buffer; ext: string; name: string }[];
  }
): Promise<Buffer> {
  const drive = google.drive({ version: 'v3', auth });
  const out = await PDFDocument.create();

  if (options.mergedPdfBuffer?.length) {
    const src = await PDFDocument.load(options.mergedPdfBuffer, { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }

  for (const doc of options.docFiles) {
    const pdfBytes = await convertOfficeDocToPdf(drive, doc.buffer, doc.ext, options.folderId);
    const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }

  for (const file of options.extraFiles || []) {
    const ext = file.ext;
    if (ext === 'pdf') {
      const src = await PDFDocument.load(file.buffer, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    } else if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
      await imageBufferToPdfPage(out, file.buffer, ext === 'jpeg' ? 'jpg' : ext);
    } else if (ext === 'doc' || ext === 'docx') {
      const pdfBytes = await convertOfficeDocToPdf(drive, file.buffer, ext, options.folderId);
      const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    } else if (ext === 'heic') {
      throw new Error(
        'HEIC files must be converted in the browser before upload. Please try again from a supported browser.'
      );
    } else {
      throw new Error(`Unsupported file type: ${file.name}`);
    }
  }

  if (out.getPageCount() === 0) {
    throw new Error('No pages could be created from the uploaded files.');
  }

  const bytes = await out.save();
  return Buffer.from(bytes);
}
