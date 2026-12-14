/**
 * Shared WinAnsi (StandardFonts / Helvetica) text sanitization for pdf-lib drawText.
 */

const WIN_ANSI_CODE_POINTS = new Set<number>([
  ...Array.from({ length: 0x7f - 0x20 }, (_, i) => 0x20 + i),
  ...Array.from({ length: 0x100 - 0xa0 }, (_, i) => 0xa0 + i),
  0x152, 0x153, 0x160, 0x161, 0x178, 0x17d, 0x17e, 0x192, 0x2c6, 0x2dc, 0x2013, 0x2014,
  0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030,
  0x2039, 0x203a, 0x20ac, 0x2122,
]);

/**
 * Make text safe for pdf-lib StandardFonts (WinAnsi). Maps common unsupported
 * arrows and replaces any other unsupported characters so drawText cannot throw.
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
