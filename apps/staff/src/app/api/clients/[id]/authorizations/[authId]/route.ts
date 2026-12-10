import { createServerClient } from "@wayfinder/supabase";
import {
  authorizationNumberCorrectionUpdate,
  clientHasLaterOrFutureAuthorization,
  duplicateAuthorizationNumberWarning,
  roleMayCorrectAuthorizationEndDate,
  roleMayCorrectAuthorizationNumber,
  shouldClearAutoCompletionAfterEndDateCorrection,
  validateAuthorizationEndDateCorrection,
  validateAuthorizationNumberCorrection,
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
 * In-place authorization corrections:
 * - endDate: admin-tier typo fix (user-session client for end_date immutability trigger)
 * - authorizationNumber: super_admin-only number correction (updates that column only)
 *
 * Neither path creates a new authorization, changes units/status/intake, or sends notifications.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id: clientId, authId } = await context.params;
    const auth = await assertClientProfileAccess(clientId, true);
    const body = (await request.json()) as {
      endDate?: unknown;
      authorizationNumber?: unknown;
    };

    if (body.authorizationNumber !== undefined) {
      return await correctAuthorizationNumber({
        auth,
        clientId,
        authId,
        authorizationNumber: body.authorizationNumber,
      });
    }

    return await correctAuthorizationEndDate({
      auth,
      clientId,
      authId,
      endDate: body.endDate,
    });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/authorizations/[authId]");
  }
}

async function correctAuthorizationNumber(opts: {
  auth: Awaited<ReturnType<typeof assertClientProfileAccess>>;
  clientId: string;
  authId: string;
  authorizationNumber: unknown;
}) {
  const { auth, clientId, authId } = opts;
  if (!roleMayCorrectAuthorizationNumber(auth.role)) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const validated = validateAuthorizationNumberCorrection({
    authorizationNumber:
      typeof opts.authorizationNumber === "string" ? opts.authorizationNumber : null,
  });
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const { data: row, error: loadErr } = await auth.admin
    .from("client_authorizations")
    .select("id, client_id, authorization_number")
    .eq("id", authId)
    .maybeSingle();
  if (loadErr) {
    return NextResponse.json({ error: loadErr.message }, { status: 500 });
  }
  if (!row || row.client_id !== clientId) {
    return NextResponse.json({ error: "Authorization not found." }, { status: 404 });
  }

  const previousNumber = (row.authorization_number as string | null)?.trim() ?? null;
  if (previousNumber === validated.authorizationNumber) {
    return NextResponse.json({
      ok: true,
      unchanged: true,
      authorizationNumber: validated.authorizationNumber,
    });
  }

  const { data: siblings, error: siblingErr } = await auth.admin
    .from("client_authorizations")
    .select("id, authorization_number")
    .neq("id", authId);
  if (siblingErr) {
    return NextResponse.json({ error: siblingErr.message }, { status: 500 });
  }
  const duplicateWarning = duplicateAuthorizationNumberWarning({
    authorizationId: authId,
    authorizationNumber: validated.authorizationNumber,
    others: (siblings ?? []) as Array<{ id: string; authorization_number: string | null }>,
  });

  // Service-role update of ONLY authorization_number — no dates/units/status/completion.
  // Sync trigger copies the current period onto clients.authorization_number when applicable.
  const { error: updErr } = await auth.admin
    .from("client_authorizations")
    .update(authorizationNumberCorrectionUpdate(validated.authorizationNumber))
    .eq("id", authId)
    .eq("client_id", clientId);

  if (updErr) {
    return NextResponse.json(
      { error: updErr.message ?? "Could not update authorization number." },
      { status: 400 }
    );
  }

  await auth.admin.from("client_intake_events").insert({
    client_id: clientId,
    actor_user_id: auth.session.effectiveUserId,
    event_type: "authorization_number_corrected",
    from_value: previousNumber,
    to_value: validated.authorizationNumber,
    metadata: {
      authorizationId: authId,
      from: previousNumber,
      to: validated.authorizationNumber,
      duplicateWarning: duplicateWarning ?? null,
    },
  });

  return NextResponse.json({
    ok: true,
    authorizationNumber: validated.authorizationNumber,
    ...(duplicateWarning ? { duplicateWarning } : {}),
  });
}

async function correctAuthorizationEndDate(opts: {
  auth: Awaited<ReturnType<typeof assertClientProfileAccess>>;
  clientId: string;
  authId: string;
  endDate: unknown;
}) {
  const { auth, clientId, authId } = opts;
  if (!roleMayCorrectAuthorizationEndDate(auth.role)) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const parsedEnd = parseAuthorizationEndDate(opts.endDate);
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
}
