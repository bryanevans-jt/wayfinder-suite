import { assertStaffExportSession } from "@/lib/export-access";
import {
  formatContactLogsDailyVprText,
  listNearbyContactLogDays,
  loadBillableMinutesForClientDay,
  loadContactLogsForEasternDay,
} from "@/lib/contact-log-daily-copy";
import { requireStaffClientAccess } from "@/lib/app-session";
import { esIsAssignedToClient } from "@/lib/es-caseload-data";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { formatBillableHours } from "@wayfinder/supabase/client-billable";
import { vocationalDirectorAssignedClientAccess } from "@wayfinder/supabase/director-scope";
import {
  respondWithLoggedError,
  USER_FACING_AUTH_REQUIRED,
  USER_FACING_FORBIDDEN,
} from "@wayfinder/supabase/error-log";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import { isVocationalDirectorRole } from "@wayfinder/supabase/roles";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const route = "api/exports/contact-logs-daily";

  const url = new URL(request.url);
  const clientId = url.searchParams.get("client")?.trim();
  const date = url.searchParams.get("date")?.trim();

  if (!clientId) {
    return NextResponse.json({ error: "client is required" }, { status: 400 });
  }
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "date is required (YYYY-MM-DD)" }, { status: 400 });
  }

  const session = await getAppSession();
  if (!session) {
    return NextResponse.json({ error: USER_FACING_AUTH_REQUIRED }, { status: 401 });
  }

  let userId = session.effectiveUserId;
  let exportRole: "es" | "supervisor" | "vocational_director" = "es";

  const vdGate = vocationalDirectorAssignedClientAccess({
    role: session.effectiveRole,
    assignedToClient: isVocationalDirectorRole(session.effectiveRole)
      ? await esIsAssignedToClient(session.effectiveUserId, clientId)
      : false,
  });
  if (vdGate === "deny") {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }
  if (vdGate === "allow") {
    exportRole = "vocational_director";
  } else {
    const auth = await assertStaffExportSession(["es", "supervisor"]);
    if (auth.error) {
      return auth.error;
    }
    userId = auth.user.id;
    exportRole = auth.role;

    const allowed = await requireStaffClientAccess(session, clientId);
    if (!allowed) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }
  }

  const actor = { userId, userRole: exportRole };

  try {
    const admin = createServiceRoleClient();
    const [rows, totalBillableMinutes] = await Promise.all([
      loadContactLogsForEasternDay(admin, clientId, date),
      loadBillableMinutesForClientDay(admin, clientId, date),
    ]);
    const text = formatContactLogsDailyVprText(rows, totalBillableMinutes);
    const nearbyDays =
      rows.length === 0 ? await listNearbyContactLogDays(admin, clientId, date, 10) : [];

    return NextResponse.json({
      text,
      count: rows.length,
      totalBillableMinutes,
      totalBillableHours: formatBillableHours(totalBillableMinutes),
      nearbyDays: nearbyDays.filter((d) => d !== date).slice(0, 8),
    });
  } catch (err) {
    return respondWithLoggedError("staff", route, err, actor);
  }
}
