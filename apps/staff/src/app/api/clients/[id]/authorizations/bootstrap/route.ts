import {
  assertClientProfileAccess,
  jsonClientProfileError,
} from "@/lib/client-profile-auth";
import {
  AUTHORIZATION_CREATED_BY_SUPER_ADMIN_EVENT,
  duplicateAuthorizationNumberWarning,
  roleMayBootstrapClientAuthorization,
  validateAuthorizationNumberCorrection,
} from "@wayfinder/supabase/authorization-completion";
import { insertClientAuthorization } from "@wayfinder/supabase/client-authorizations";
import {
  parseAuthorizationEndDate,
  parseAuthorizationStartDate,
  parseAuthorizedHours,
  serviceAllowsAuthorizationHoursAndEndDateFields,
  validateOptionalAuthorizationEndAgainstStart,
} from "@wayfinder/supabase/referral-authorization-fields";
import {
  USER_FACING_FORBIDDEN,
  USER_FACING_NOT_FOUND,
} from "@wayfinder/supabase/error-log";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Super Admin only: create the client's first/current authorization period when
 * history is missing (required auth #; optional hours/end date). Does not change
 * other roles' renew flows.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id: clientId } = await context.params;
    const auth = await assertClientProfileAccess(clientId, true);
    if (!roleMayBootstrapClientAuthorization(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const validatedNumber = validateAuthorizationNumberCorrection({
      authorizationNumber:
        typeof body.authorizationNumber === "string" ? body.authorizationNumber : null,
    });
    if (!validatedNumber.ok) {
      return NextResponse.json({ error: validatedNumber.error }, { status: 400 });
    }

    const startParsed = body.startDate
      ? parseAuthorizationStartDate(body.startDate)
      : ({ ok: true as const, value: localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE) });
    if (!startParsed.ok) {
      return NextResponse.json({ error: startParsed.error }, { status: 400 });
    }
    const end = parseAuthorizationEndDate(body.endDate);
    if (!end.ok) {
      return NextResponse.json({ error: end.error }, { status: 400 });
    }
    const hours = parseAuthorizedHours(body.authorizedHours);
    if (!hours.ok) {
      return NextResponse.json({ error: hours.error }, { status: 400 });
    }
    const endVsStart = validateOptionalAuthorizationEndAgainstStart({
      startDate: startParsed.value,
      endDate: end.value,
    });
    if (!endVsStart.ok) {
      return NextResponse.json({ error: endVsStart.error }, { status: 400 });
    }

    const { data: client, error: clientErr } = await auth.admin
      .from("clients")
      .select("id, current_service_id")
      .eq("id", clientId)
      .maybeSingle();
    if (clientErr) {
      return NextResponse.json({ error: clientErr.message }, { status: 500 });
    }
    if (!client) {
      return NextResponse.json({ error: USER_FACING_NOT_FOUND }, { status: 404 });
    }

    const serviceId =
      (typeof body.serviceId === "string" ? body.serviceId.trim() : "") ||
      ((client.current_service_id as string | null) ?? "").trim();
    if (!serviceId) {
      return NextResponse.json(
        { error: "This client has no current service — assign a service before adding authorization." },
        { status: 400 }
      );
    }

    const { data: service } = await auth.admin
      .from("services")
      .select("name")
      .eq("id", serviceId)
      .maybeSingle();
    if (!service || !serviceAllowsAuthorizationHoursAndEndDateFields(service.name as string)) {
      return NextResponse.json(
        { error: "A valid service is required to add an authorization." },
        { status: 400 }
      );
    }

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
            "This client already has authorization history. Use Renew / add new authorization or Edit authorization number instead.",
        },
        { status: 400 }
      );
    }

    const { data: others, error: othersErr } = await auth.admin
      .from("client_authorizations")
      .select("id, authorization_number");
    if (othersErr) {
      return NextResponse.json({ error: othersErr.message }, { status: 500 });
    }
    const duplicateWarning = duplicateAuthorizationNumberWarning({
      authorizationId: "",
      authorizationNumber: validatedNumber.authorizationNumber,
      others: (others ?? []) as Array<{ id: string; authorization_number: string | null }>,
    });

    const inserted = await insertClientAuthorization(auth.admin, {
      clientId,
      authorizationNumber: validatedNumber.authorizationNumber,
      serviceId,
      startDate: startParsed.value,
      endDate: end.value,
      authorizedHours: hours.value,
      createdBy: auth.session.actorUserId,
    });
    if ("error" in inserted) {
      return NextResponse.json({ error: inserted.error }, { status: 400 });
    }

    await auth.admin.from("client_intake_events").insert({
      client_id: clientId,
      actor_user_id: auth.session.effectiveUserId,
      event_type: AUTHORIZATION_CREATED_BY_SUPER_ADMIN_EVENT,
      from_value: null,
      to_value: validatedNumber.authorizationNumber,
      metadata: {
        authorizationId: inserted.id,
        authorizationNumber: validatedNumber.authorizationNumber,
        serviceId,
        startDate: startParsed.value,
        endDate: end.value,
        authorizedHours: hours.value,
        duplicateWarning: duplicateWarning ?? null,
      },
    });

    return NextResponse.json({
      ok: true,
      id: inserted.id,
      authorizationNumber: validatedNumber.authorizationNumber,
      startDate: startParsed.value,
      endDate: end.value,
      authorizedHours: hours.value,
      ...(duplicateWarning ? { duplicateWarning } : {}),
    });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/authorizations/bootstrap");
  }
}
