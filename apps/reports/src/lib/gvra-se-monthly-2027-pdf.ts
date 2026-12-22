import { existsSync } from "node:fs";
import path from "node:path";

const TEMPLATE_RELATIVE = path.join("gvra-se-forms", "form-b.pdf");

function resolveFormBPath(): string | null {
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
 * Fill the official GVRA SE Monthly Progress Report (01.2027) PDF.
 * Until `gvra-se-forms/form-b.pdf` is present, this throws a clear setup error.
 */
export async function fillGvraSeMonthly2027Pdf(
  _reportData: Record<string, unknown>,
  _typedEsName: string,
  _signatureData: string
): Promise<Uint8Array> {
  const templatePath = resolveFormBPath();
  if (!templatePath) {
    throw new Error(
      "Official GVRA template missing: place form-b.pdf under gvra-se-forms/"
    );
  }
  // Official fill logic lands here once the template PDF is available.
  throw new Error(
    "Official GVRA template missing: place form-b.pdf under gvra-se-forms/"
  );
}
