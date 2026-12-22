import { existsSync } from "node:fs";
import path from "node:path";

const TEMPLATE_RELATIVE = path.join("gvra-se-forms", "form-a.pdf");

export const GVRA_SE_TIMESHEET_TEMPLATE_MISSING =
  "Official GVRA template missing: place form-a.pdf under gvra-se-forms/";

export function resolveGvraSeTimesheetTemplatePath(
  cwd = process.cwd()
): string | null {
  const candidates = [
    path.join(cwd, TEMPLATE_RELATIVE),
    path.join(cwd, "..", "..", TEMPLATE_RELATIVE),
    path.join(cwd, "..", TEMPLATE_RELATIVE),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Fill the official GVRA Supported Employment Time Sheet (01.2027) PDF for Billable Hours.
 * Until `gvra-se-forms/form-a.pdf` is present, throws a clear setup error (callers map to 503).
 */
export async function fillGvraSeTimesheetPdfBytes(
  _reportData: Record<string, unknown>
): Promise<Uint8Array> {
  const templatePath = resolveGvraSeTimesheetTemplatePath();
  if (!templatePath) {
    throw new Error(GVRA_SE_TIMESHEET_TEMPLATE_MISSING);
  }
  // Official fill logic lands here once the template PDF is available.
  throw new Error(GVRA_SE_TIMESHEET_TEMPLATE_MISSING);
}

export function isGvraSeTimesheetTemplateMissingError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Official GVRA template missing/i.test(message);
}
