import {
  assertClientProfileAccess,
  jsonClientProfileError,
} from "@/lib/client-profile-auth";
import {
  CONTACT_LOG_EXCEPTION_GRANTED_EVENT,
  CONTACT_LOG_EXCEPTION_REVOKED_EVENT,
  grantContactLogException,
  listContactLogExceptionsForClient,
  revokeContactLogException,
  roleMayManageContactLogExceptions,
} from "@wayfinder/supabase/contact-log-exceptions";
import { USER_FACING_FORBIDDEN } from "@wayfinder/supabase/error-log";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const auth = await assertClientProfileAccess(id);
    if (!roleMayManageContactLogExceptions(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }
    const rows = await listContactLogExceptionsForClient(auth.admin, id);
    return NextResponse.json({
      exceptions: rows.map((r) => ({
        id: r.id,
        staffUserId: r.staff_user_id,
        grantedBy: r.granted_by,
        grantedAt: r.granted_at,
        revokedAt: r.revoked_at,
        revokedBy: r.revoked_by,
        note: r.note,
        active: !r.revoked_at,
      })),
    });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/contact-log-exceptions");
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const auth = await assertClientProfileAccess(id, true);
    if (!roleMayManageContactLogExceptions(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const staffUserId = String(body.staffUserId ?? "").trim();
    if (!staffUserId) {
      return NextResponse.json({ error: "Select a specialist." }, { status: 400 });
    }

    const { data: assignment } = await auth.admin
      .from("es_client_assignments")
      .select("es_user_id")
      .eq("client_id", id)
      .eq("es_user_id", staffUserId)
      .maybeSingle();
    if (!assignment?.es_user_id) {
      return NextResponse.json(
        { error: "Exception can only be granted to a specialist assigned to this client." },
        { status: 400 }
      );
    }

    const result = await grantContactLogException(auth.admin, {
      clientId: id,
      staffUserId,
      grantedBy: auth.session.actorUserId,
      note: typeof body.note === "string" ? body.note : null,
    });
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.migrationRequired ? 503 : 400 }
      );
    }

    await auth.admin.from("client_intake_events").insert({
      client_id: id,
      actor_user_id: auth.session.actorUserId,
      event_type: CONTACT_LOG_EXCEPTION_GRANTED_EVENT,
      from_value: null,
      to_value: staffUserId,
      metadata: {
        exception_id: result.id,
        note: typeof body.note === "string" ? body.note.trim() || null : null,
      },
    });

    return NextResponse.json({ ok: true, id: result.id });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/contact-log-exceptions");
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const auth = await assertClientProfileAccess(id, true);
    if (!roleMayManageContactLogExceptions(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const exceptionId = String(body.exceptionId ?? "").trim();
    if (!exceptionId) {
      return NextResponse.json({ error: "Exception id is required." }, { status: 400 });
    }

    const { data: existing } = await auth.admin
      .from("client_contact_log_exceptions")
      .select("id, staff_user_id, client_id, revoked_at")
      .eq("id", exceptionId)
      .eq("client_id", id)
      .maybeSingle();
    if (!existing?.id) {
      return NextResponse.json({ error: "Exception not found." }, { status: 404 });
    }
    if (existing.revoked_at) {
      return NextResponse.json({ ok: true });
    }

    const result = await revokeContactLogException(auth.admin, {
      exceptionId,
      revokedBy: auth.session.actorUserId,
    });
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.migrationRequired ? 503 : 400 }
      );
    }

    await auth.admin.from("client_intake_events").insert({
      client_id: id,
      actor_user_id: auth.session.actorUserId,
      event_type: CONTACT_LOG_EXCEPTION_REVOKED_EVENT,
      from_value: existing.staff_user_id as string,
      to_value: null,
      metadata: { exception_id: exceptionId },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/contact-log-exceptions");
  }
}
