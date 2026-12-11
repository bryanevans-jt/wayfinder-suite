import {
  assertClientProfileAccess,
  jsonClientProfileError,
} from "@/lib/client-profile-auth";
import { insertClientAuthorization, loadClientAuthorizations } from "@wayfinder/supabase/client-authorizations";
import {
  canAddClientAuthorization,
  canViewClientAuthorizedHoursFields,
  parseAuthorizationEndDate,
  parseOptionalAuthorizationStartDate,
  parseAuthorizedHours,
  serviceAllowsAuthorizationHoursAndEndDateFields,
  validateOptionalAuthorizationEndAgainstStart,
} from "@wayfinder/supabase/referral-authorization-fields";
import {
  respondWithLoggedError,
  USER_FACING_FORBIDDEN,
  USER_FACING_NOT_FOUND,
} from "@wayfinder/supabase/error-log";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const auth = await assertClientProfileAccess(id);
    if (!canViewClientAuthorizedHoursFields(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }
    const rows = await loadClientAuthorizations(auth.admin, id);
    return NextResponse.json({
      authorizations: rows.map((r) => ({
        id: r.id,
        authorizationNumber: r.authorization_number,
        serviceId: r.service_id,
        serviceName: Array.isArray(r.services)
          ? (r.services[0]?.name ?? null)
          : (r.services?.name ?? null),
        startDate: r.start_date,
        endDate: r.end_date,
        authorizedHours: r.authorized_hours,
        notes: r.notes,
        createdAt: r.created_at,
      })),
    });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/authorizations");
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const auth = await assertClientProfileAccess(id, true);
    if (!canAddClientAuthorization(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const startParsed = parseOptionalAuthorizationStartDate(body.startDate);
    if (!startParsed.ok) {
      return NextResponse.json({ error: startParsed.error }, { status: 400 });
    }
    const startDate =
      startParsed.value ?? localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
    const end = parseAuthorizationEndDate(body.endDate);
    if (!end.ok) {
      return NextResponse.json({ error: end.error }, { status: 400 });
    }
    const hours = parseAuthorizedHours(body.authorizedHours);
    if (!hours.ok) {
      return NextResponse.json({ error: hours.error }, { status: 400 });
    }
    const endVsStart = validateOptionalAuthorizationEndAgainstStart({
      startDate,
      endDate: end.value,
    });
    if (!endVsStart.ok) {
      return NextResponse.json({ error: endVsStart.error }, { status: 400 });
    }

    const serviceId = (body.serviceId as string | undefined)?.trim();
    if (!serviceId) {
      return NextResponse.json({ error: "Service is required." }, { status: 400 });
    }
    const { data: service } = await auth.admin.from("services").select("name").eq("id", serviceId).maybeSingle();
    if (!service || !serviceAllowsAuthorizationHoursAndEndDateFields(service.name as string)) {
      return NextResponse.json(
        { error: "A valid service is required to add an authorization." },
        { status: 400 }
      );
    }

    const result = await insertClientAuthorization(auth.admin, {
      clientId: id,
      authorizationNumber: (body.authorizationNumber as string | undefined) ?? null,
      serviceId,
      startDate,
      endDate: end.value,
      authorizedHours: hours.value,
      notes: (body.notes as string | undefined) ?? null,
      createdBy: auth.session.actorUserId,
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json({ ok: true, id: result.id });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/authorizations");
  }
}