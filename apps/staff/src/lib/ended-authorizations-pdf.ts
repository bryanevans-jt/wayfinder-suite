import {
  DEVELOPER_BADGE_LOGO_PATH,
  WAYFINDER_LOGO_PATH,
  WAYFINDER_PWA_ICON_PATH,
} from "@wayfinder/branding";
import { formatAuthorizationHoursAmount } from "@wayfinder/supabase/authorization-billed-hours";
import type { EndedAuthorizationRow } from "@wayfinder/supabase/ended-authorizations-data";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export type EndedAuthorizationsPdfInput = {
  title: string;
  subtitle: string;
  groupBy: "all" | "specialist" | "office" | "counselor";
  rows: EndedAuthorizationRow[];
  publicDir: string;
};

const PAGE_WIDTH = 792; // landscape letter
const PAGE_HEIGHT = 612;
const MARGIN = 36;
const BODY_SIZE = 8;
const TITLE_SIZE = 14;

/**
 * Code points Helvetica/StandardFonts can encode (WinAnsi). Built from pdf-lib's
 * encoder — anything outside this set must be replaced before drawText.
 */
const WIN_ANSI_CODE_POINTS = new Set<number>([
  ...Array.from({ length: 0x7f - 0x20 }, (_, i) => 0x20 + i),
  ...Array.from({ length: 0x100 - 0xa0 }, (_, i) => 0xa0 + i),
  0x152, 0x153, 0x160, 0x161, 0x178, 0x17d, 0x17e, 0x192, 0x2c6, 0x2dc, 0x2013, 0x2014,
  0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030,
  0x2039, 0x203a, 0x20ac, 0x2122,
]);

/**
 * Make text safe for pdf-lib StandardFonts (WinAnsi). Maps the date-range arrow
 * and drops/replaces any other unsupported characters so drawText cannot throw.
 */
export function sanitizePdfWinAnsiText(text: string): string {
  const prepared = text
    .replace(/\s*\u2192\s*/g, " to ")
    .replace(/\s*\u2190\s*/g, " from ")
    .replace(/[\t\r\n]+/g, " ");

  let out = "";
  for (const ch of prepared) {
    const code = ch.codePointAt(0);
    if (code == null) continue;
    if (code > 0xffff) {
      out += "?";
      continue;
    }
    out += WIN_ANSI_CODE_POINTS.has(code) ? ch : "?";
  }
  return out;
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

function resolveLogo(publicDir: string): { bytes: Uint8Array; kind: "png" | "jpg" } | null {
  for (const rel of [DEVELOPER_BADGE_LOGO_PATH, WAYFINDER_LOGO_PATH, WAYFINDER_PWA_ICON_PATH]) {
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

function groupLabel(row: EndedAuthorizationRow, groupBy: EndedAuthorizationsPdfInput["groupBy"]): string {
  if (groupBy === "specialist") return row.specialistName?.trim() || "Unassigned";
  if (groupBy === "office") return row.officeName?.trim() || "No office";
  if (groupBy === "counselor") {
    const name = row.counselorName?.trim() || "No counselor";
    return row.counselorEmail ? `${name} <${row.counselorEmail}>` : name;
  }
  return "All";
}

function hoursLine(row: EndedAuthorizationRow): string {
  const approved =
    row.approvedHours == null ? "—" : formatAuthorizationHoursAmount(row.approvedHours);
  const billed = formatAuthorizationHoursAmount(row.billedHours);
  let remaining = "—";
  if (row.remainingHours != null) {
    remaining =
      row.remainingHours >= 0
        ? `${formatAuthorizationHoursAmount(row.remainingHours)} left`
        : `${formatAuthorizationHoursAmount(Math.abs(row.remainingHours))} over`;
  }
  return `${approved} / ${billed} / ${remaining}`;
}

function renewalLine(row: EndedAuthorizationRow): string {
  if (!row.renewalRequested) return "No";
  const when = row.renewalRequestedAt
    ? new Date(row.renewalRequestedAt).toLocaleString("en-US", {
        timeZone: "America/New_York",
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
  const who = row.renewalRequestedByName ?? "Staff";
  return when ? `Yes · ${when} · ${who}` : `Yes · ${who}`;
}

export async function buildEndedAuthorizationsPdf(
  input: EndedAuthorizationsPdfInput
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let logoImage = null as Awaited<ReturnType<typeof doc.embedPng>> | null;
  const logo = resolveLogo(input.publicDir);
  if (logo) {
    logoImage =
      logo.kind === "jpg" ? await doc.embedJpg(logo.bytes) : await doc.embedPng(logo.bytes);
  }

  const groups = new Map<string, EndedAuthorizationRow[]>();
  for (const row of input.rows) {
    const key = groupLabel(row, input.groupBy);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const sortedKeys =
    input.groupBy === "all"
      ? ["All"]
      : [...groups.keys()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

  let page: PDFPage = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;

  function ensureSpace(needed: number) {
    if (y - needed < MARGIN) {
      page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
      drawHeader(page, font, bold, false);
    }
  }

  function drawHeader(p: PDFPage, body: PDFFont, head: PDFFont, first: boolean) {
    let top = PAGE_HEIGHT - MARGIN;
    if (logoImage && first) {
      const scale = Math.min(140 / logoImage.width, 36 / logoImage.height);
      p.drawImage(logoImage, {
        x: MARGIN,
        y: top - logoImage.height * scale,
        width: logoImage.width * scale,
        height: logoImage.height * scale,
      });
      top -= 44;
    }
    drawSafeText(p, input.title, {
      x: MARGIN,
      y: top - 14,
      size: TITLE_SIZE,
      font: head,
      color: rgb(0.05, 0.25, 0.15),
    });
    top -= 28;
    drawSafeText(p, input.subtitle, {
      x: MARGIN,
      y: top - 10,
      size: BODY_SIZE,
      font: body,
      color: rgb(0.2, 0.2, 0.2),
    });
    y = top - 24;
  }

  drawHeader(page, font, bold, true);

  for (const key of sortedKeys) {
    const rows = input.groupBy === "all" ? input.rows : (groups.get(key) ?? []);
    if (rows.length === 0) continue;

    if (input.groupBy !== "all") {
      ensureSpace(28);
      drawSafeText(page, key, {
        x: MARGIN,
        y: y - 12,
        size: 11,
        font: bold,
        color: rgb(0.1, 0.1, 0.1),
      });
      y -= 22;
    }

    for (const row of rows) {
      ensureSpace(54);
      const line1 = `${row.clientName} · ${row.serviceName ?? "Service"} · Auth #${
        row.authorizationNumber?.trim() || "—"
      }`;
      drawSafeText(page, line1.slice(0, 120), {
        x: MARGIN,
        y: y - 10,
        size: BODY_SIZE,
        font: bold,
        color: rgb(0.05, 0.05, 0.05),
      });
      y -= 14;

      const timing =
        row.daysSinceEnded != null
          ? `${row.daysSinceEnded} day(s) since ended`
          : row.daysUntilEnding != null
            ? `${row.daysUntilEnding} day(s) until ending`
            : "";
      const line2 = `${row.startDate} to ${row.endDate}${timing ? ` · ${timing}` : ""} · Hours ${hoursLine(row)}`;
      drawSafeText(page, line2.slice(0, 140), {
        x: MARGIN,
        y: y - 10,
        size: BODY_SIZE,
        font,
        color: rgb(0.2, 0.2, 0.2),
      });
      y -= 14;

      const counselor = row.counselorName
        ? row.counselorEmail
          ? `${row.counselorName} <${row.counselorEmail}>`
          : row.counselorName
        : "—";
      const line3 = `Specialist: ${row.specialistName ?? "—"} · Office: ${
        row.officeName ?? "—"
      } · Counselor: ${counselor} · Renewal: ${renewalLine(row)}${
        row.hidden ? " · Hidden" : ""
      }`;
      drawSafeText(page, line3.slice(0, 150), {
        x: MARGIN,
        y: y - 10,
        size: BODY_SIZE,
        font,
        color: rgb(0.25, 0.25, 0.25),
      });
      y -= 20;
    }
  }

  if (input.rows.length === 0) {
    drawSafeText(page, "No authorizations for this export.", {
      x: MARGIN,
      y: y - 12,
      size: BODY_SIZE,
      font,
      color: rgb(0.3, 0.3, 0.3),
    });
  }

  return doc.save();
}
