import { existsSync } from "node:fs";
import path from "node:path";

const FORM_A = path.join("gvra-se-forms", "form-a.pdf");
const FORM_B = path.join("gvra-se-forms", "form-b.pdf");

export const GVRA_SE_TIMESHEET_TEMPLATE_MISSING =
  "Official GVRA template missing: place form-a.pdf under gvra-se-forms/";

export const GVRA_SE_MONTHLY_TEMPLATE_MISSING =
  "Official GVRA template missing: place form-b.pdf under gvra-se-forms/";

function resolveTemplate(
  relative: string,
  cwd = process.cwd()
): string | null {
  const candidates = [
    path.join(cwd, relative),
    path.join(cwd, "..", relative),
    path.join(cwd, "..", "..", relative),
    path.join(cwd, "..", "..", "..", relative),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolveGvraSeTimesheetTemplatePath(
  cwd = process.cwd()
): string | null {
  return resolveTemplate(FORM_A, cwd);
}

export function resolveGvraSeMonthlyTemplatePath(
  cwd = process.cwd()
): string | null {
  return resolveTemplate(FORM_B, cwd);
}

export function isGvraSeTemplateMissingError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Official GVRA template missing/i.test(message);
}
