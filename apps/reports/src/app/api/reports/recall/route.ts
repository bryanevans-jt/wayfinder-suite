import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportApiLoggedError, resolveReportErrorActor } from "@/lib/api-error";
import { NextResponse } from "next/server";

const RECALL_SKIP = new Set([
  "jobdevelopment",
  "month",
  "daterangecovers",
  "datereportsubmitted",
  "hoursofcoaching",
]);

function toCamel(s: string): string {
  return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}

export async function GET(request: Request) {
  const route = "api/reports/recall";
  try {
    const { searchParams } = new URL(request.url);
    const adHoc = searchParams.get("adHoc") === "true";
    const wayfinderClientId = searchParams.get("wayfinderClientId")?.trim();
    const clientId = searchParams.get("clientId")?.trim();
    const reportTypeSlug = searchParams.get("reportTypeSlug")?.trim();

    if (adHoc) {
      return NextResponse.json({});
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email?.endsWith("@thejoshuatree.org")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const actor = await resolveReportErrorActor();
    const admin = createAdminClient();
    let row: Record<string, unknown> | null = null;

    if (wayfinderClientId) {
      const { data, error } = await admin
        .from("monthly_se_reports")
        .select("*")
        .eq("wayfinder_client_id", wayfinderClientId)
        .maybeSingle();
      if (error) return reportApiLoggedError(route, error, actor);
      row = data as Record<string, unknown> | null;
    }

    if (!row && clientId) {
      const { data, error } = await admin
        .from("monthly_se_reports")
        .select("*")
        .eq("client_id", clientId)
        .maybeSingle();
      if (error) return reportApiLoggedError(route, error, actor);
      row = data as Record<string, unknown> | null;
    }

    const recall: Record<string, unknown> = {};
    if (row) {
      for (const [key, value] of Object.entries(row)) {
        if (
          key === "id" ||
          key === "client_id" ||
          key === "wayfinder_client_id" ||
          key === "last_submitted" ||
          key === "last_submitted_month" ||
          key === "created_at" ||
          key === "updated_at"
        ) {
          continue;
        }
        const camel = toCamel(key);
        if (RECALL_SKIP.has(camel.toLowerCase())) {
          continue;
        }
        recall[camel] = value;
      }
    }

    if (reportTypeSlug === "seMonthly2027" && wayfinderClientId) {
      const { data: submission, error: snapErr } = await admin
        .from("formal_report_submissions")
        .select("field_snapshot")
        .eq("wayfinder_client_id", wayfinderClientId)
        .eq("report_type_slug", "seMonthly2027")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (snapErr) return reportApiLoggedError(route, snapErr, actor);
      const snap = submission?.field_snapshot as Record<string, unknown> | undefined;
      if (snap && typeof snap === "object") {
        for (const [key, value] of Object.entries(snap)) {
          if (key === "pdfByteLength") continue;
          const camelKey = key;
          if (RECALL_SKIP.has(camelKey.toLowerCase())) continue;
          recall[camelKey] = value;
        }
      }
    }

    return NextResponse.json(recall);
  } catch (e) {
    return reportApiLoggedError(route, e);
  }
}
