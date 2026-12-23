import { isPreEtsApiError, requirePreEtsApi } from "@/lib/pre-ets-api-auth";
import { NextResponse } from "next/server";

/**
 * Disabled: spreadsheet instructor names must never change school assignments.
 * Assignments are managed only on the Assignments tab (or the new-school prompt).
 */
export async function POST() {
  const auth = await requirePreEtsApi("setup");
  if (isPreEtsApiError(auth)) return auth;

  return NextResponse.json(
    {
      error:
        "Updating school assignments from the spreadsheet is disabled. Use the Assignments tab (or the new-school prompt after upload).",
    },
    { status: 410 }
  );
}
