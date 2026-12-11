import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { loadKraBillableComplianceRollup } from "@wayfinder/supabase/kra-billable-compliance";
import { DEFAULT_KRA_HOURS_PER_CLIENT } from "@wayfinder/supabase/kra-billable-settings";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import { respondWithLoggedError } from "@wayfinder/supabase/error-log";
import {
  isFieldSpecialistRole,
  isSupervisorRole,
} from "@wayfinder/supabase/roles";
import { NextResponse } from "next/server";
import {
  calendarMonthBoundsFromKey,
  currentMonthKey,
  loadBillableMinutesForDateRange,
} from "@/lib/es-time-data";
import { loadClientDisplayNameById } from "@/lib/client-display-names";
import { loadStaffNameById } from "@/lib/staff-names";

export const dynamic = "force-dynamic";

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

function canViewOwnKra(role: string | null | undefined): boolean {
  return isFieldSpecialistRole(role) || isSupervisorRole(role);
}

/**
 * Specialist (ES/TS/supervisor) KRA expectation card — caller's own staff row
 * plus hours billed so far in the month.
 */
export async function GET(request: Request) {
  const route = "api/kra-billable-compliance/mine";
  const session = await getAppSession();
  const role = session?.effectiveRole ?? null;
  if (!session || !canViewOwnKra(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(request.url);
  const monthParam = url.searchParams.get("month")?.trim() ?? "";
  const monthKey = MONTH_KEY_RE.test(monthParam) ? monthParam : currentMonthKey();
  const staffUserId = session.effectiveUserId;

  try {
    const admin = createServiceRoleClient();
    const nameByStaffId = await loadStaffNameById(admin, [staffUserId], "Team member");

    const { data: links } = await admin
      .from("es_client_assignments")
      .select("client_id")
      .eq("es_user_id", staffUserId);
    const clientIds = [...new Set((links ?? []).map((l) => l.client_id as string))];
    const nameByClientId = await loadClientDisplayNameById(admin, clientIds);

    const rollup = await loadKraBillableComplianceRollup(
      admin,
      monthKey,
      nameByStaffId,
      nameByClientId
    );

    const mine =
      rollup.rows.find((r) => r.staffUserId === staffUserId) ??
      ({
        staffUserId,
        staffName: nameByStaffId.get(staffUserId) ?? "Team member",
        role: role,
        inScopeClientCount: 0,
        metCount: 0,
        missedCount: 0,
        complianceLabel: "0 / 0",
        totalBillableMinutes: 0,
        totalBillableHours: "0.0",
        averageBillableHoursPerClient: "0.0",
        expectedBillableMinutes: 0,
        expectedBillableHours: "0.0",
        percentOfExpectedHours: "—",
        legacyBillableMinutes: 0,
        legacyBillableHours: "0.0",
        clients: [],
      } as const);

    const { start, end } = calendarMonthBoundsFromKey(monthKey);
    // Payroll-style total (all clients) — Legacy hours are returned separately and
    // must not inflate the KRA Expected progress (totalBillableMinutes).
    const billedMinutes = await loadBillableMinutesForDateRange(
      admin,
      staffUserId,
      start,
      end
    );

    const thresholdHours =
      mine.clients.find((c) => c.countsTowardExpected)?.thresholdHours ??
      mine.clients[0]?.thresholdHours ??
      DEFAULT_KRA_HOURS_PER_CLIENT;

    return NextResponse.json({
      monthKey: rollup.monthKey,
      monthLabel: rollup.monthLabel,
      frozen: rollup.frozen,
      closedAt: rollup.closedAt,
      settings: rollup.settings,
      expectedHoursPerClient: thresholdHours,
      expectedBillableMinutes: mine.expectedBillableMinutes,
      expectedBillableHours: mine.expectedBillableHours,
      percentOfExpectedHours: mine.percentOfExpectedHours,
      /** Non-Legacy KRA billable minutes toward Expected (110 / 125 style progress). */
      kraBilledMinutes: mine.totalBillableMinutes,
      kraBilledHours: mine.totalBillableHours,
      legacyBillableMinutes: mine.legacyBillableMinutes,
      legacyBillableHours: mine.legacyBillableHours,
      billedMinutes,
      row: mine,
    });
  } catch (err) {
    return respondWithLoggedError("staff", route, err, {
      userId: session.effectiveUserId,
      userRole: role,
    });
  }
}
