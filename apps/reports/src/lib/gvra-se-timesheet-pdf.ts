import { existsSync } from "node:fs";
import path from "node:path";

const TEMPLATE_RELATIVE = path.join("gvra-se-forms", "form-a.pdf");

function resolveFormAPath(): string | null {
  const candidates = [
    path.join(process.cwd(), TEMPLATE_RELATIVE),
    path.join(process.cwd(), "..", "..", TEMPLATE_RELATIVE),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Fill the official GVRA Supported Employment Time Sheet (01.2027) PDF.
 * Until `gvra-se-forms/form-a.pdf` is present, this throws a clear setup error.
 */
export async function fillGvraSeTimesheetPdf(
  _reportData: Record<string, unknown>
): Promise<Uint8Array> {
  const templatePath = resolveFormAPath();
  if (!templatePath) {
    throw new Error(
      "Official GVRA template missing: place form-a.pdf under gvra-se-forms/"
    );
  }
  // Official fill logic lands here once the template PDF is available.
  throw new Error(
    "Official GVRA template missing: place form-a.pdf under gvra-se-forms/"
  );
}
