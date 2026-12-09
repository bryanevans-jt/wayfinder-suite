import { createServerClient } from "@wayfinder/supabase";
import {
  clientHasLaterOrFutureAuthorization,
  roleMayCorrectAuthorizationEndDate,
  shouldClearAutoCompletionAfterEndDateCorrection,
  validateAuthorizationEndDateCorrection,
} from "@wayfinder/supabase/authorization-completion";
import {
  assertClientProfileAccess,
  jsonClientProfileError,
} from "@/lib/client-profile-auth";
import { parseAuthorizationEndDate } from "@wayfinder/supabase/referral-authorization-fields";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { USER_FACING_FORBIDDEN } from "@wayfinder/supabase/error-log";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string; authId: string }> };

/**
 * Admin-tier typo fix for authorization end_date only.
 * Runs the UPDATE on the user session client so the DB trigger
 * (prevent_client_authorization_end_date_mutation + auth_user_is_admin_tier) enforces access.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id: clientId, authId } = await context.params;
    const auth = await assertClientProfileAccess(clientId, true);
    if (!roleMayCorrectAuthorizationEndDate(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }

    const body = (await request.json()) as { endDate?: unknown };
    const parsedEnd = parseAuthorizationEndDate(body.endDate);
    if (!parsedEnd.ok) {
      return NextResponse.json({ error: parsedEnd.error }, { status: 400 });
    }
    if (!parsedEnd.value) {
      return NextResponse.json({ error: "Authorization end date is required." }, { status: 400 });
    }

    const { data: row, error: loadErr } = await auth.admin
      .from("client_authorizations")
      .select(
        "id, client_id, start_date, end_date, completed_at, completion_source, completed_by"
      )
      .eq("id", authId)
      .maybeSingle();
    if (loadErr) {
      return NextResponse.json({ error: loadErr.message }, { status: 500 });
    }
    if (!row || row.client_id !== clientId) {
      return NextResponse.json({ error: "Authorization not found." }, { status: 404 });
    }

    const validated = validateAuthorizationEndDateCorrection({
      startDate: row.start_date as string,
      endDate: parsedEnd.value,
    });
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const previousEnd = (row.end_date as string | null)?.slice(0, 10) ?? null;
    if (previousEnd === validated.endDate) {
      return NextResponse.json({ ok: true, unchanged: true, endDate: validated.endDate });
    }

    // User-session client so auth.uid() is set for the immutability trigger.
    const supabase = await createServerClient();
    const { error: updErr } = await supabase
      .from("client_authorizations")
      .update({ end_date: validated.endDate })
      .eq("id", authId)
      .eq("client_id", clientId);

    if (updErr) {
      const msg = updErr.message ?? "Could not update end date.";
      if (/cannot be changed|admin tier may correct/i.test(msg)) {
        return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
      }
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    // Sync trigger updates clients.authorization_end_date for the current auth automatically.

    const { data: siblingRows } = await auth.admin
      .from("client_authorizations")
      .select("id, start_date")
      .eq("client_id", clientId);

    const todayYmd = localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
    const clearAuto = shouldClearAutoCompletionAfterEndDateCorrection({
      completionSource: row.completion_source as string | null,
      completedAt: row.completed_at as string | null,
      newEndDate: validated.endDate,
      todayYmd,
      hasLaterOrFutureAuthorization: clientHasLaterOrFutureAuthorization({
        candidate: { id: authId, start_date: row.start_date as string },
        all: (siblingRows ?? []) as Array<{ id: string; start_date: string }>,
        todayYmd,
      }),
    });

    if (clearAuto) {
      await auth.admin
        .from("client_authorizations")
        .update({
          completed_at: null,
          completion_source: null,
          completed_by: auth.session.effectiveUserId,
        })
        .eq("id", authId);
    }

    // Audit trail (same pattern as referral/portal assignment events).
    await auth.admin.from("client_intake_events").insert({
      client_id: clientId,
      actor_user_id: auth.session.effectiveUserId,
      event_type: "authorization_end_date_corrected",
      to_value: validated.endDate,
      metadata: {
        authorizationId: authId,
        from: previousEnd,
        to: validated.endDate,
        clearedAutoCompletion: clearAuto,
      },
    });

    return NextResponse.json({
      ok: true,
      endDate: validated.endDate,
      clearedAutoCompletion: clearAuto,
    });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/authorizations/[authId]");
  }
}
