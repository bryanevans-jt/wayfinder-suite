'use client';

import { PDFDocument } from 'pdf-lib';

const MAX_DIMENSION = 2000;
const JPEG_QUALITY = 0.82;
const PAGE_WIDTH = 612; // US Letter points
const PAGE_HEIGHT = 792;
const MARGIN = 36;

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'heic']);
const DOC_EXTS = new Set(['doc', 'docx']);
const PDF_EXT = 'pdf';

function getExt(name: string): string {
  return name.split('.').pop()?.toLowerCase() || '';
}

async function heicToJpegFile(file: File): Promise<File> {
  const heic2any = (await import('heic2any')).default;
  const result = await heic2any({
    blob: file,
    toType: 'image/jpeg',
    quality: JPEG_QUALITY,
  });
  const blob = Array.isArray(result) ? result[0] : result;
  const name = file.name.replace(/\.heic$/i, '.jpg').replace(/\.heif$/i, '.jpg');
  return new File([blob], name, { type: 'image/jpeg' });
}

/** Resize / re-encode an image to JPEG bytes (handles EXIF orientation when supported). */
async function imageToJpegBytes(file: File): Promise<Uint8Array> {
  let input = file;
  const ext = getExt(file.name);
  if (ext === 'heic' || file.type === 'image/heic' || file.type === 'image/heif') {
    input = await heicToJpegFile(file);
  }

  const bitmap = await createImageBitmap(input, {
    // Honor EXIF orientation from phone photos when the browser supports it
    imageOrientation: 'from-image',
  } as ImageBitmapOptions);

  try {
    let { width, height } = bitmap;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare image for PDF conversion.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Image compression failed.'))),
        'image/jpeg',
        JPEG_QUALITY
      );
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

async function addJpegPage(pdfDoc: PDFDocument, jpegBytes: Uint8Array): Promise<void> {
  const image = await pdfDoc.embedJpg(jpegBytes);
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

export type PreparedIntakeUpload = {
  /** Single PDF built client-side from images + PDFs (order preserved). */
  mergedPdf: File | null;
  /** Word docs left for server-side Drive conversion. */
  docFiles: File[];
};

/**
 * Convert HEIC/JPEG/PNG/PDF uploads into one PDF on the client (keeps payload small),
 * and leave .doc/.docx for the API to convert via Google Drive.
 */
export async function prepareIntakeUpload(files: File[]): Promise<PreparedIntakeUpload> {
  const docFiles: File[] = [];
  const pdfDoc = await PDFDocument.create();
  let addedPages = 0;

  for (const file of files) {
    const ext = getExt(file.name);
    if (DOC_EXTS.has(ext)) {
      docFiles.push(file);
      continue;
    }
    if (ext === PDF_EXT || file.type === 'application/pdf') {
      const bytes = await file.arrayBuffer();
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const pages = await pdfDoc.copyPages(src, src.getPageIndices());
      for (const page of pages) {
        pdfDoc.addPage(page);
        addedPages += 1;
      }
      continue;
    }
    if (IMAGE_EXTS.has(ext) || file.type.startsWith('image/')) {
      const jpegBytes = await imageToJpegBytes(file);
      await addJpegPage(pdfDoc, jpegBytes);
      addedPages += 1;
      continue;
    }
    throw new Error(`Unsupported file type: ${file.name}`);
  }

  if (addedPages === 0 && docFiles.length === 0) {
    throw new Error('Please upload at least one supported file.');
  }

  let mergedPdf: File | null = null;
  if (addedPages > 0) {
    const pdfBytes = await pdfDoc.save();
    const blob = new Blob(
      [pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) as ArrayBuffer],
      { type: 'application/pdf' }
    );
    mergedPdf = new File([blob], 'intake-merged.pdf', { type: 'application/pdf' });
  }

  return { mergedPdf, docFiles };
}
