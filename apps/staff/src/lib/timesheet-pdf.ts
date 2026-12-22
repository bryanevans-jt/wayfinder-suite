import {
  DEVELOPER_BADGE_LOGO_PATH,
  WAYFINDER_LOGO_PATH,
  WAYFINDER_PWA_ICON_PATH,
} from "@wayfinder/branding";
import { displayServiceTimes, minutesToDecimalHours } from "@wayfinder/supabase/es-time-tracking";
import { shouldUseGvraSeTimesheetPdfLayout } from "@wayfinder/supabase/gvra-se-timesheet-signatures";
import { sanitizePdfWinAnsiText } from "@/lib/pdf-winansi";
import { fillGvraSeTimesheetPdfBytes } from "@/lib/gvra-se-timesheet-pdf";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFImage, type PDFFont, type PDFPage } from "pdf-lib";
import JSZip from "jszip";
import type { EsTimeEntryRow } from "@/lib/es-time-data";

export type ClientTimesheetPdfInput = {
  clientName: string;
  esName: string;
  weekStart: string;
  weekEnd: string;
  /** Optional override for the period line (e.g. month label). */
  periodLabel?: string;
  entries: EsTimeEntryRow[];
  approvedAt: string | null;
  approvedByName: string | null;
  publicDir: string;
};

export type ClientTimesheetGroup = {
  clientId: string;
  clientName: string;
  entries: EsTimeEntryRow[];
  /** Dominant service name from entries (for SE vs generic layout selection). */
  serviceName?: string | null;
};

/** Pick a representative service name from timesheet entries for layout routing. */
export function resolveTimesheetGroupServiceName(
  entries: EsTimeEntryRow[]
): string | null {
  for (const entry of entries) {
    const name = entry.service_name?.trim();
    if (name) return name;
  }
  return null;
}

export type TimesheetPdfLaidOutRow = {
  pageIndex: number;
  kind: "column_header" | "entry" | "total";
  /** Top horizontal divider (PDF y). */
  topY: number;
  /** Bottom horizontal divider (PDF y). */
  bottomY: number;
  /** First text baseline (highest). */
  firstTextBaseline: number;
  /** Last text baseline (lowest). */
  lastTextBaseline: number;
  entryId?: string;
};

export type ClientTimesheetPdfLayout = {
  pageCount: number;
  entryRowCount: number;
  totalMinutes: number;
  totalHoursLabel: string;
  rows: TimesheetPdfLaidOutRow[];
};

export type ClientTimesheetPdfBuildResult = {
  bytes: Uint8Array;
  layout: ClientTimesheetPdfLayout;
};

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 48;
/** ~60% of the prior 200pt logo width so more rows fit per page. */
const LOGO_MAX_WIDTH = 120;
const BODY_SIZE = 8;
const HEADING_SIZE = 10;
const TITLE_SIZE = 13;
const LINE_HEIGHT = 10;
const ROW_PAD_TOP = 4;
const ROW_PAD_BOTTOM = 4;
const FOOTER_RESERVE = 24;
const CONTENT_BOTTOM = MARGIN + FOOTER_RESERVE;
const GRID_COLOR = rgb(0.75, 0.75, 0.75);

/** Date widened so "Nov 1, 2026" fits on one line; other columns rebalanced. */
const COL_X = [MARGIN, 128, 236, 292, 348, 384] as const;
const COL_WIDTHS = [80, 108, 56, 56, 36, PAGE_WIDTH - MARGIN - 384] as const;
const COL_RIGHT = PAGE_WIDTH - MARGIN;
const VERTICAL_XS = [...COL_X, COL_RIGHT] as const;

function formatDisplayDate(isoDate: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${isoDate}T12:00:00`));
}

function formatApprovedAt(iso: string | null): string | null {
  if (!iso) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

function sanitizeFilename(value: string): string {
  return value
    .trim()
    .replace(/[<>:"/\\|?*]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 80) || "client";
}

function resolveJoshuaTreeLogo(publicDir: string): { bytes: Uint8Array; kind: "png" | "jpg" } | null {
  const candidates = [
    DEVELOPER_BADGE_LOGO_PATH,
    WAYFINDER_LOGO_PATH,
    WAYFINDER_PWA_ICON_PATH,
    "/favicon.png",
  ];

  for (const rel of candidates) {
    const filePath = path.join(publicDir, rel.replace(/^\//, ""));
    if (!existsSync(filePath)) continue;
    const bytes = readFileSync(filePath);
    const lower = filePath.toLowerCase();
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
      return { bytes, kind: "jpg" };
    }
    return { bytes, kind: "png" };
  }

  return null;
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = sanitizePdfWinAnsiText(text);
  const words = safe.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = words[0] ?? "";

  for (const word of words.slice(1)) {
    const next = `${current} ${word}`;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines;
}

async function embedLogo(
  pdfDoc: PDFDocument,
  publicDir: string
): Promise<{ image: PDFImage; width: number; height: number } | null> {
  const logo = resolveJoshuaTreeLogo(publicDir);
  if (!logo) return null;

  const image =
    logo.kind === "jpg" ? await pdfDoc.embedJpg(logo.bytes) : await pdfDoc.embedPng(logo.bytes);
  const scale = LOGO_MAX_WIDTH / image.width;
  return {
    image,
    width: image.width * scale,
    height: image.height * scale,
  };
}

function measureRowHeight(cells: string[], font: PDFFont, fontBold: PDFFont, bold: boolean): number {
  const activeFont = bold ? fontBold : font;
  let maxLines = 1;
  cells.forEach((cell, index) => {
    const lines = wrapText(cell, activeFont, BODY_SIZE, COL_WIDTHS[index] - 4);
    maxLines = Math.max(maxLines, lines.length);
  });
  return ROW_PAD_TOP + maxLines * LINE_HEIGHT + ROW_PAD_BOTTOM;
}

function drawSafeText(
  page: PDFPage,
  text: string,
  opts: {
    x: number;
    y: number;
    size: number;
    font: PDFFont;
    color: ReturnType<typeof rgb>;
  }
) {
  page.drawText(sanitizePdfWinAnsiText(text), opts);
}

function drawHorizontal(page: PDFPage, y: number, thickness: number) {
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: COL_RIGHT, y },
    thickness,
    color: GRID_COLOR,
  });
}

function drawVerticals(page: PDFPage, topY: number, bottomY: number) {
  for (const x of VERTICAL_XS) {
    page.drawLine({
      start: { x, y: topY },
      end: { x, y: bottomY },
      thickness: 0.5,
      color: GRID_COLOR,
    });
  }
}

function drawTableRow(
  page: PDFPage,
  font: PDFFont,
  fontBold: PDFFont,
  topY: number,
  cells: string[],
  bold = false
): TimesheetPdfLaidOutRow & { nextTopY: number } {
  const activeFont = bold ? fontBold : font;
  const wrappedCells = cells.map((cell, index) =>
    wrapText(cell, activeFont, BODY_SIZE, COL_WIDTHS[index] - 4)
  );
  const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
  const height = ROW_PAD_TOP + maxLines * LINE_HEIGHT + ROW_PAD_BOTTOM;
  const bottomY = topY - height;
  const firstTextBaseline = topY - ROW_PAD_TOP - BODY_SIZE;
  const lastTextBaseline = firstTextBaseline - (maxLines - 1) * LINE_HEIGHT;

  drawHorizontal(page, topY, bold ? 1 : 0.5);

  for (let lineIndex = 0; lineIndex < maxLines; lineIndex += 1) {
    wrappedCells.forEach((lines, index) => {
      const text = lines[lineIndex] ?? "";
      if (!text) return;
      drawSafeText(page, text, {
        x: COL_X[index],
        y: firstTextBaseline - lineIndex * LINE_HEIGHT,
        size: BODY_SIZE,
        font: activeFont,
        color: rgb(0.1, 0.1, 0.1),
      });
    });
  }

  drawHorizontal(page, bottomY, bold ? 1 : 0.5);
  drawVerticals(page, topY, bottomY);

  return {
    pageIndex: 0,
    kind: bold ? "column_header" : "entry",
    topY,
    bottomY,
    firstTextBaseline,
    lastTextBaseline,
    nextTopY: bottomY,
  };
}

function buildMetaLines(input: ClientTimesheetPdfInput): string[] {
  const metaLines = [
    `Client: ${input.clientName}`,
    `Employment Specialist: ${input.esName}`,
    input.periodLabel
      ? input.periodLabel
      : `Pay week: ${formatDisplayDate(input.weekStart)} – ${formatDisplayDate(input.weekEnd)}`,
  ];

  const approvedLabel = formatApprovedAt(input.approvedAt);
  if (approvedLabel) {
    const approver = input.approvedByName ? ` by ${input.approvedByName}` : "";
    metaLines.push(`Supervisor approved: ${approvedLabel}${approver}`);
  }
  return metaLines;
}

function drawPageChrome(
  page: PDFPage,
  font: PDFFont,
  fontBold: PDFFont,
  logo: { image: PDFImage; width: number; height: number } | null,
  metaLines: string[]
): number {
  let y = PAGE_HEIGHT - MARGIN;

  if (logo) {
    page.drawImage(logo.image, {
      x: (PAGE_WIDTH - logo.width) / 2,
      y: y - logo.height,
      width: logo.width,
      height: logo.height,
    });
    y -= logo.height + 14;
  }

  const title = "Timesheet — Vocational Services";
  const titleWidth = fontBold.widthOfTextAtSize(sanitizePdfWinAnsiText(title), TITLE_SIZE);
  drawSafeText(page, title, {
    x: (PAGE_WIDTH - titleWidth) / 2,
    y,
    size: TITLE_SIZE,
    font: fontBold,
    color: rgb(0.12, 0.35, 0.2),
  });
  y -= 20;

  for (const line of metaLines) {
    drawSafeText(page, line, {
      x: MARGIN,
      y,
      size: HEADING_SIZE,
      font,
      color: rgb(0.15, 0.15, 0.15),
    });
    y -= 14;
  }

  return y - 6;
}

function stampPageNumbers(pdfDoc: PDFDocument, font: PDFFont) {
  const pages = pdfDoc.getPages();
  const total = pages.length;
  for (let i = 0; i < total; i += 1) {
    const label = sanitizePdfWinAnsiText(`Page ${i + 1} of ${total}`);
    const width = font.widthOfTextAtSize(label, 8);
    pages[i].drawText(label, {
      x: (PAGE_WIDTH - width) / 2,
      y: MARGIN - 6,
      size: 8,
      font,
      color: rgb(0.35, 0.35, 0.35),
    });
  }
}

export async function buildClientTimesheetPdfWithLayout(
  input: ClientTimesheetPdfInput
): Promise<ClientTimesheetPdfBuildResult> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const logo = await embedLogo(pdfDoc, input.publicDir);
  const metaLines = buildMetaLines(input);
  const headerCells = ["Date", "Activity", "Start", "End", "Min", "Narrative"];
  const headerHeight = measureRowHeight(headerCells, font, fontBold, true);

  const sortedEntries = [...input.entries].sort((a, b) =>
    a.service_date.localeCompare(b.service_date)
  );
  const totalMinutes = sortedEntries.reduce((sum, entry) => sum + entry.duration_minutes, 0);
  const totalHoursLabel = `Total for client: ${minutesToDecimalHours(totalMinutes)} hours`;
  const totalBlockHeight = HEADING_SIZE + 12;

  const layoutRows: TimesheetPdfLaidOutRow[] = [];
  let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let pageIndex = 0;
  let y = drawPageChrome(page, font, fontBold, logo, metaLines);

  function startNewPage(): void {
    page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pageIndex += 1;
    y = drawPageChrome(page, font, fontBold, logo, metaLines);
  }

  function ensureColumnHeader(): void {
    if (y - headerHeight < CONTENT_BOTTOM) {
      startNewPage();
    }
    const drawn = drawTableRow(page, font, fontBold, y, headerCells, true);
    layoutRows.push({
      pageIndex,
      kind: "column_header",
      topY: drawn.topY,
      bottomY: drawn.bottomY,
      firstTextBaseline: drawn.firstTextBaseline,
      lastTextBaseline: drawn.lastTextBaseline,
    });
    y = drawn.nextTopY;
  }

  ensureColumnHeader();

  for (const entry of sortedEntries) {
    const times = displayServiceTimes(entry);
    const cells = [
      formatDisplayDate(entry.service_date),
      entry.activity_name,
      times.start,
      times.end,
      String(entry.duration_minutes),
      entry.narrative ?? "",
    ];
    const rowHeight = measureRowHeight(cells, font, fontBold, false);
    if (y - rowHeight < CONTENT_BOTTOM) {
      startNewPage();
      ensureColumnHeader();
    }
    const drawn = drawTableRow(page, font, fontBold, y, cells, false);
    layoutRows.push({
      pageIndex,
      kind: "entry",
      topY: drawn.topY,
      bottomY: drawn.bottomY,
      firstTextBaseline: drawn.firstTextBaseline,
      lastTextBaseline: drawn.lastTextBaseline,
      entryId: entry.id,
    });
    y = drawn.nextTopY;
  }

  if (y - totalBlockHeight < CONTENT_BOTTOM) {
    startNewPage();
  }
  y -= 8;
  const totalTop = y + HEADING_SIZE;
  drawSafeText(page, totalHoursLabel, {
    x: MARGIN,
    y,
    size: HEADING_SIZE,
    font: fontBold,
    color: rgb(0.1, 0.1, 0.1),
  });
  layoutRows.push({
    pageIndex,
    kind: "total",
    topY: totalTop,
    bottomY: y - 4,
    firstTextBaseline: y,
    lastTextBaseline: y,
  });

  stampPageNumbers(pdfDoc, font);

  const bytes = await pdfDoc.save();
  return {
    bytes,
    layout: {
      pageCount: pdfDoc.getPageCount(),
      entryRowCount: layoutRows.filter((r) => r.kind === "entry").length,
      totalMinutes,
      totalHoursLabel,
      rows: layoutRows,
    },
  };
}

export async function buildClientTimesheetPdf(input: ClientTimesheetPdfInput): Promise<Uint8Array> {
  const result = await buildClientTimesheetPdfWithLayout(input);
  return result.bytes;
}

export type BuildRoutedClientTimesheetPdfInput = ClientTimesheetPdfInput & {
  /** YYYY-MM service month for GVRA SE layout gate. */
  monthKey?: string | null;
  serviceName?: string | null;
  contactByLogId?: Map<
    string,
    {
      contactLogId: string;
      inCommunity: boolean | null;
      categories: string[];
      otherDescription: string | null;
    }
  >;
  signatures?: {
    participantDataUrl?: string | null;
    participantSignedAt?: string | null;
    guardianDataUrl?: string | null;
    guardianSignedAt?: string | null;
    specialistDataUrl?: string | null;
    specialistSignedAt?: string | null;
  };
  vrAuthorization?: string | null;
};

/**
 * Route Traditional SE (2027+) clients to the official GVRA SE timesheet fill path.
 * Other services keep the generic "Timesheet — Vocational Services" layout.
 * Throws template-missing errors for SE clients (callers map to 503 — do not fall back).
 */
export async function buildRoutedClientTimesheetPdf(
  input: BuildRoutedClientTimesheetPdfInput
): Promise<Uint8Array> {
  const monthKey = input.monthKey?.trim() || input.weekStart.slice(0, 7);
  const serviceName =
    input.serviceName?.trim() || resolveTimesheetGroupServiceName(input.entries);

  if (
    shouldUseGvraSeTimesheetPdfLayout({
      serviceName,
      monthKey,
    })
  ) {
    return fillGvraSeTimesheetPdfBytes({
      clientName: input.clientName,
      esName: input.esName,
      month: monthKey,
      weekStart: input.weekStart,
      weekEnd: input.weekEnd,
      periodLabel: input.periodLabel ?? null,
      entries: input.entries,
      contactByLogId: input.contactByLogId,
      signatures: input.signatures,
      vrAuthorization: input.vrAuthorization ?? null,
    });
  }

  return buildClientTimesheetPdf(input);
}

export function groupApprovedClientEntries(entries: EsTimeEntryRow[]): ClientTimesheetGroup[] {
  const groups = new Map<string, ClientTimesheetGroup>();

  for (const entry of entries) {
    if (entry.status === "rejected" || !entry.client_id) continue;
    const existing = groups.get(entry.client_id) ?? {
      clientId: entry.client_id,
      clientName: entry.client_name ?? "Client",
      entries: [] as EsTimeEntryRow[],
      serviceName: null as string | null,
    };
    existing.entries.push(entry);
    if (!existing.serviceName && entry.service_name?.trim()) {
      existing.serviceName = entry.service_name.trim();
    }
    groups.set(entry.client_id, existing);
  }

  return [...groups.values()].sort((a, b) => a.clientName.localeCompare(b.clientName));
}

export async function buildClientTimesheetPdfZip(
  groups: ClientTimesheetGroup[],
  shared: Omit<ClientTimesheetPdfInput, "clientName" | "entries"> & {
    fileStem?: string;
    monthKey?: string | null;
  }
): Promise<Uint8Array> {
  const zip = new JSZip();
  const stem = shared.fileStem ?? shared.weekStart;

  for (const group of groups) {
    const pdfBytes = await buildRoutedClientTimesheetPdf({
      ...shared,
      clientName: group.clientName,
      entries: group.entries,
      serviceName: group.serviceName ?? resolveTimesheetGroupServiceName(group.entries),
      monthKey: shared.monthKey,
    });
    const filename = `timesheet-${sanitizeFilename(group.clientName)}-${stem}.pdf`;
    zip.file(filename, pdfBytes);
  }

  return zip.generateAsync({ type: "uint8array" });
}
