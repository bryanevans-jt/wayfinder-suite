import { createServerClient } from "@wayfinder/supabase";
import {
  authorizationNumberCorrectionUpdate,
  authorizedHoursCorrectionUpdate,
  clientHasLaterOrFutureAuthorization,
  duplicateAuthorizationNumberWarning,
  isProfileAuthorizationSentinel,
  resolveProfileAuthorizationStartDateYmd,
  roleMayCorrectAuthorizationEndDate,
  roleMayCorrectAuthorizationNumber,
  roleMayCorrectAuthorizedHours,
  shouldClearAutoCompletionAfterEndDateCorrection,
  validateAuthorizationEndDateCorrection,
  validateAuthorizationNumberCorrection,
} from "@wayfinder/supabase/authorization-completion";
import {
  assertClientProfileAccess,
  jsonClientProfileError,
} from "@/lib/client-profile-auth";
import { ensureInitialClientAuthorizationFromProfile } from "@wayfinder/supabase/client-authorizations";
import {
  parseAuthorizationEndDate,
  parseAuthorizedHours,
} from "@wayfinder/supabase/referral-authorization-fields";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { USER_FACING_FORBIDDEN } from "@wayfinder/supabase/error-log";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string; authId: string }> };

/**
 * In-place authorization corrections:
 * - endDate: admin-tier typo fix (user-session client for end_date immutability trigger)
 * - authorizationNumber: super_admin or operations_specialist number correction (updates that column only)
 * - authorizedHours: super_admin only hours edit/clear (empty → null; 0 stays 0)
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
      authorizedHours?: unknown;
    };

    if (body.authorizationNumber !== undefined) {
      return await correctAuthorizationNumber({
        auth,
        clientId,
        authId,
        authorizationNumber: body.authorizationNumber,
      });
    }

    if (Object.prototype.hasOwnProperty.call(body, "authorizedHours")) {
      return await correctAuthorizedHours({
        auth,
        clientId,
        authId,
        authorizedHours: body.authorizedHours,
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

async function correctAuthorizedHours(opts: {
  auth: Awaited<ReturnType<typeof assertClientProfileAccess>>;
  clientId: string;
  authId: string;
  authorizedHours: unknown;
}) {
  const { auth, clientId, authId } = opts;
  if (!roleMayCorrectAuthorizedHours(auth.role)) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  if (isProfileAuthorizationSentinel(authId)) {
    return NextResponse.json(
      {
        error:
          "Add or open an authorization history row before editing authorized hours.",
      },
      { status: 400 }
    );
  }

  const parsed = parseAuthorizedHours(opts.authorizedHours);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { data: row, error: loadErr } = await auth.admin
    .from("client_authorizations")
    .select("id, client_id, authorized_hours")
    .eq("id", authId)
    .maybeSingle();
  if (loadErr) {
    return NextResponse.json({ error: loadErr.message }, { status: 500 });
  }
  if (!row || row.client_id !== clientId) {
    return NextResponse.json({ error: "Authorization not found." }, { status: 404 });
  }

  const previousHours =
    row.authorized_hours == null || !Number.isFinite(Number(row.authorized_hours))
      ? null
      : Number(row.authorized_hours);
  if (previousHours === parsed.value) {
    return NextResponse.json({
      ok: true,
      unchanged: true,
      authorizedHours: parsed.value,
    });
  }

  // Service-role update of ONLY authorized_hours — sync trigger copies onto the
  // client profile when this row is the current authorization.
  const { error: updErr } = await auth.admin
    .from("client_authorizations")
    .update(authorizedHoursCorrectionUpdate(parsed.value))
    .eq("id", authId)
    .eq("client_id", clientId);

  if (updErr) {
    return NextResponse.json(
      { error: updErr.message ?? "Could not update authorized hours." },
      { status: 400 }
    );
  }

  await auth.admin.from("client_intake_events").insert({
    client_id: clientId,
    actor_user_id: auth.session.effectiveUserId,
    event_type: "authorization_hours_corrected",
    from_value: previousHours == null ? null : String(previousHours),
    to_value: parsed.value == null ? null : String(parsed.value),
    metadata: {
      authorizationId: authId,
      from: previousHours,
      to: parsed.value,
    },
  });

  return NextResponse.json({
    ok: true,
    authorizedHours: parsed.value,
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

  if (isProfileAuthorizationSentinel(authId)) {
    return await correctProfileAuthorizationEndDate({
      auth,
      clientId,
      endDate: parsedEnd.value,
    });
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
    return NextResponse.json({
      ok: true,
      unchanged: true,
      id: authId,
      endDate: validated.endDate,
    });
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
    id: authId,
    endDate: validated.endDate,
    clearedAutoCompletion: clearAuto,
  });
}

/** Create the first history row from profile fields with the corrected end date. */
async function correctProfileAuthorizationEndDate(opts: {
  auth: Awaited<ReturnType<typeof assertClientProfileAccess>>;
  clientId: string;
  endDate: string;
}) {
  const { auth, clientId, endDate } = opts;

  const { count, error: countErr } = await auth.admin
    .from("client_authorizations")
    .select("id", { count: "exact", head: true })
    .eq("client_id", clientId);
  if (countErr) {
    return NextResponse.json({ error: countErr.message }, { status: 500 });
  }
  if ((count ?? 0) > 0) {
    return NextResponse.json(
      {
        error:
          "This client already has authorization history. Refresh and edit the history row.",
      },
      { status: 400 }
    );
  }

  const { data: client, error: clientErr } = await auth.admin
    .from("clients")
    .select(
      "id, authorization_number, authorized_hours, authorization_end_date, current_service_id, created_at, referred_at"
    )
    .eq("id", clientId)
    .maybeSingle();
  if (clientErr) {
    return NextResponse.json({ error: clientErr.message }, { status: 500 });
  }
  if (!client) {
    return NextResponse.json({ error: "Client not found." }, { status: 404 });
  }

  const serviceId = (client.current_service_id as string | null)?.trim() || "";
  if (!serviceId) {
    return NextResponse.json(
      { error: "This client has no current service — assign a service before correcting." },
      { status: 400 }
    );
  }

  const todayYmd = localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
  const createdAtYmd = client.created_at
    ? localDateStringInTz(new Date(client.created_at as string), STAFF_CLOCK_TIMEZONE)
    : null;
  const referredAtYmd = client.referred_at
    ? localDateStringInTz(new Date(client.referred_at as string), STAFF_CLOCK_TIMEZONE)
    : null;
  const startDate = resolveProfileAuthorizationStartDateYmd({
    createdAtYmd,
    referredAtYmd,
    endDateYmd: endDate,
    todayYmd,
  });

  const validated = validateAuthorizationEndDateCorrection({
    startDate,
    endDate,
  });
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const previousEnd =
    (client.authorization_end_date as string | null)?.trim().slice(0, 10) || null;
  const hours =
    client.authorized_hours == null || !Number.isFinite(Number(client.authorized_hours))
      ? null
      : Number(client.authorized_hours);

  const seeded = await ensureInitialClientAuthorizationFromProfile(auth.admin, {
    clientId,
    serviceId,
    authorizationNumber: (client.authorization_number as string | null) ?? null,
    authorizationEndDate: validated.endDate,
    authorizedHours: hours,
    startDateYmd: startDate,
    createdBy: auth.session.actorUserId,
  });
  if ("error" in seeded) {
    return NextResponse.json({ error: seeded.error }, { status: 400 });
  }
  if (!seeded.id) {
    return NextResponse.json(
      { error: "Could not create authorization history from the client profile." },
      { status: 400 }
    );
  }

  // If a concurrent request created a row first, still apply the corrected end date.
  if (!seeded.created) {
    const supabase = await createServerClient();
    const { error: updErr } = await supabase
      .from("client_authorizations")
      .update({ end_date: validated.endDate })
      .eq("id", seeded.id)
      .eq("client_id", clientId);
    if (updErr) {
      const msg = updErr.message ?? "Could not update end date.";
      if (/cannot be changed|admin tier may correct/i.test(msg)) {
        return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
      }
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }

  await auth.admin.from("client_intake_events").insert({
    client_id: clientId,
    actor_user_id: auth.session.effectiveUserId,
    event_type: "authorization_end_date_corrected",
    from_value: previousEnd,
    to_value: validated.endDate,
    metadata: {
      authorizationId: seeded.id,
      from: previousEnd,
      to: validated.endDate,
      createdFromProfile: seeded.created,
      clearedAutoCompletion: false,
    },
  });

  return NextResponse.json({
    ok: true,
    id: seeded.id,
    endDate: validated.endDate,
    createdFromProfile: seeded.created,
    clearedAutoCompletion: false,
  });
}
