import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildJobDevelopmentContactRows, buildJobDevelopmentFromContactLogs } from "@/lib/job-development-prefill";
import { resolveReportingEsName } from "@/lib/es-display-name";
import { formatClientAddress } from "@/lib/tn-prefill";
import { assertReportingUser, getCaseloadClientById } from "@/lib/wayfinder-caseload";
import { buildSeMonthly2027WayfinderPrefill } from "@/lib/se-monthly-2027-prefill";
import { isGvraSe2027ServiceMonth } from "@/lib/gvra-se-effective";
import { reportApiCatchError } from "@/lib/api-error";
import { isIndividualJobPlacementServiceName } from "@wayfinder/branding";
import { mapToJtsgVmrServiceProvided } from "@/lib/jtsg-vmr-service-provided";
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
    const month = searchParams.get("month")?.trim() ?? new Date().toISOString().slice(0, 7);
    const report = searchParams.get("report")?.trim();

    if (!clientId) {
      return NextResponse.json({ error: "clientId required" }, { status: 400 });
    }

    const admin = createAdminClient();
    await assertReportingUser(admin, user.id);
    // Pass report month so the temporary Dec 2026 reassignment exception only
    // unlocks December 2026 — not other months for history-only clients.
    const client = await getCaseloadClientById(admin, user.id, clientId, {
      reportMonth: month,
    });
    if (!client) {
      return NextResponse.json({ error: "Client not found in your caseload" }, { status: 404 });
    }

    // Direct/indirect footer is only for Individual Job Placement on the JTSG VMR.
    const includeIjpDirectIndirectBreakdown =
      report === "jtsgvmr" && isIndividualJobPlacementServiceName(client.serviceName);
    const jobDevelopment = await buildJobDevelopmentFromContactLogs(admin, clientId, month, {
      includeIjpDirectIndirectBreakdown,
    });
    const jobDevelopmentContacts = await buildJobDevelopmentContactRows(admin, clientId, month);

    const { data: clientRow } = await admin
      .from("clients")
      .select(
        "home_address_line1, home_address_line2, home_city, home_state, home_zip"
      )
      .eq("id", clientId)
      .maybeSingle();

    const { data: profile } = await admin
      .from("profiles")
      .select("full_name, first_name, last_name")
      .eq("id", user.id)
      .maybeSingle();

    const esName = resolveReportingEsName(profile, user.user_metadata);

    const base = {
      clientId: client.id,
      clientName: client.name,
      clientAddress: clientRow ? formatClientAddress(clientRow) : "",
      counselorName: client.counselorName ?? "",
      employmentGoal: client.employmentGoal ?? "",
      esName,
      officeState: client.officeState,
      jobDevelopment,
      jobDevelopmentContacts,
      /** JTSG VMR Service Provided dropdown; empty when not IJP / WRT / Job Coaching. */
      serviceProvided: mapToJtsgVmrServiceProvided(client.serviceName),
    };

    if (report === "seMonthly2027" && isGvraSe2027ServiceMonth(month)) {
      const se2027 = await buildSeMonthly2027WayfinderPrefill(admin, {
        clientId,
        monthKey: month,
      });
      return NextResponse.json({ ...base, ...se2027 });
    }

    return NextResponse.json(base);
  } catch (e) {
    return reportApiCatchError("api/wayfinder/prefill", e);
  }
}
