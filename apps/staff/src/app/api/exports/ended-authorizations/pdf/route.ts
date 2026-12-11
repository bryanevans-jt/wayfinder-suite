import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  canViewEndedAuthorizationsPage,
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
  const includeHidden = sp.get("includeHidden") === "1";

  const admin = createServiceRoleClient();
  const payload = await loadEndedAuthorizations(admin, {
    tab,
    includeHidden,
  });

  const publicDir = path.join(process.cwd(), "public");
  const title =
    tab === "ended" ? "Ended Authorizations" : "Expiring Soon Authorizations";
  const subtitle = `As of ${payload.todayYmd} (America/New_York) · Grouped by ${groupBy} · ${payload.rows.length} row(s)`;

  const pdfBytes = await buildEndedAuthorizationsPdf({
    title,
    subtitle,
    groupBy,
    rows: payload.rows,
    publicDir,
  });

  const stem = tab === "ended" ? "ended-authorizations" : "expiring-authorizations";
  return new NextResponse(Buffer.from(pdfBytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${stem}-${groupBy}-${payload.todayYmd}.pdf"`,
    },
  });
}
