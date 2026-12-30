import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildSeTimesheetPrefill } from "@/lib/se-timesheet-prefill";
import { assertReportingUser, getCaseloadClientById } from "@/lib/wayfinder-caseload";
import {
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from "@/lib/gvra-se-effective";
import { reportApiCatchError } from "@/lib/api-error";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email?.endsWith("@thejoshuatree.org")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const clientId = searchParams.get("clientId")?.trim();
    const month = searchParams.get("month")?.trim() ?? "";

    if (!clientId) {
      return NextResponse.json({ error: "clientId required" }, { status: 400 });
    }
    if (!isGvraSe2027ServiceMonth(month)) {
      return NextResponse.json({ error: GVRA_SE_2027_MONTH_ERROR }, { status: 400 });
    }

    const admin = createAdminClient();
    await assertReportingUser(admin, user.id);
    // Timesheet months are 2027+; pass month so Dec 2026 history exception does not apply.
    const client = await getCaseloadClientById(admin, user.id, clientId, {
      reportMonth: month,
    });
    if (!client) {
      return NextResponse.json({ error: "Client not found in your caseload" }, { status: 404 });
    }

    const prefill = await buildSeTimesheetPrefill(admin, {
      clientId,
      clientName: client.name,
      monthKey: month,
    });

    return NextResponse.json(prefill);
  } catch (e) {
    return reportApiCatchError("api/wayfinder/se-timesheet-prefill", e);
  }
}