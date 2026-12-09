import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { runAuthorizationAutoComplete } from "@wayfinder/supabase/authorization-completion";
import { runAuthorizationWarningsScan } from "@wayfinder/supabase/authorization-warnings";
import { respondWithCronLoggedError } from "@wayfinder/supabase/error-log";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { NextResponse } from "next/server";

function authorizeCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return process.env.NODE_ENV !== "production";
  }
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Daily soft authorization-warning notifications for assigned ES/TS (no action blocking),
 * plus auto service-complete for ended authorizations after the grace period.
 */
export async function GET(request: Request) {
  const route = "api/cron/authorization-warnings";
  if (!authorizeCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const admin = createServiceRoleClient();
    const todayYmd = localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
    const [warnings, autoComplete] = await Promise.all([
      runAuthorizationWarningsScan(admin),
      runAuthorizationAutoComplete(admin, { todayYmd }),
    ]);
    return NextResponse.json({ ok: true, warnings, autoComplete });
  } catch (error) {
    return respondWithCronLoggedError("staff", route, error);
  }
}
