import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  canViewEndedAuthorizationsPage,
  endedAuthorizationsIncludeHiddenAllowed,
  type EndedAuthorizationTab,
} from "@wayfinder/supabase/ended-authorizations";
import { loadEndedAuthorizations } from "@wayfinder/supabase/ended-authorizations-data";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import { buildEndedAuthorizationsPdf } from "@/lib/ended-authorizations-pdf";
import { NextRequest, NextResponse } from "next/server";
import path from "node:path";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const session = await getAppSession();
  if (!session || !canViewEndedAuthorizationsPage(session.effectiveRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sp = request.nextUrl.searchParams;
  const tabParam = (sp.get("tab") ?? "ended").trim().toLowerCase();
  const tab: EndedAuthorizationTab = tabParam === "expiring" ? "expiring" : "ended";
  const groupByRaw = (sp.get("groupBy") ?? "all").trim().toLowerCase();
  const groupBy =
    groupByRaw === "specialist" || groupByRaw === "office" || groupByRaw === "counselor"
      ? groupByRaw
      : "all";
  const includeHidden = endedAuthorizationsIncludeHiddenAllowed(
    session.effectiveRole,
    sp.get("includeHidden")
  );

  const admin = createServiceRoleClient();
  const payload = await loadEndedAuthorizations(admin, {
    tab,
    includeHidden,
  });

  const publicDir = path.join(process.cwd(), "public");
  const title =
    tab === "ended" ? "Ended Authorizations" : "Expiring Soon Authorizations";
  const subtitle = `As of ${payload.todayYmd} (America/New_York) · Grouped by ${groupBy} · ${payload.rows.length} row(s)`;

  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await buildEndedAuthorizationsPdf({
      title,
      subtitle,
      groupBy,
      rows: payload.rows,
      publicDir,
    });
  } catch (err) {
    console.error("[ended-authorizations/pdf] PDF generation failed", err);
    const message =
      "The Ended Authorizations PDF could not be generated. Please try again, or contact Bryan if this keeps happening.";
    return new NextResponse(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>PDF unavailable</title></head><body><p>${message}</p></body></html>`,
      {
        status: 500,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }
    );
  }

  const stem = tab === "ended" ? "ended-authorizations" : "expiring-authorizations";
  return new NextResponse(Buffer.from(pdfBytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${stem}-${groupBy}-${payload.todayYmd}.pdf"`,
    },
  });
}
