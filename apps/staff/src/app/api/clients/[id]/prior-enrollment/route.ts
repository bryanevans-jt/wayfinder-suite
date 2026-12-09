import {
  assertClientProfileAccess,
  jsonClientProfileError,
} from "@/lib/client-profile-auth";
import { canLinkPriorEnrollment, setClientPriorEnrollmentLink } from "@wayfinder/supabase/prior-enrollment-link";
import { isPriorEnrollmentClosed } from "@wayfinder/supabase/referral-intake";
import { sanitizeClientSearchQuery } from "@wayfinder/supabase/prior-enrollment-search";
import { USER_FACING_FORBIDDEN } from "@wayfinder/supabase/error-log";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET — search closed/archived enrollments to link as earlier enrollment.
 * PATCH — set or clear prior_client_id (admin tier + Accounts). Never reactivates.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id: clientId } = await context.params;
    const auth = await assertClientProfileAccess(clientId);
    if (!canLinkPriorEnrollment(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }

    const q = sanitizeClientSearchQuery(
      new URL(request.url).searchParams.get("q") ?? ""
    );
    if (q.length < 2) {
      return NextResponse.json({ candidates: [] });
    }

    const pattern = `%${q}%`;
    const { data: rows, error } = await auth.admin
      .from("clients")
      .select(
        "id, full_name, contact_email, date_of_birth, archived_at, intake_status, is_demo, current_service_id, current_stage_id, created_at"
      )
      .neq("id", clientId)
      .neq("intake_status", "discarded")
      .or(`full_name.ilike.${pattern},contact_email.ilike.${pattern}`)
      .order("created_at", { ascending: false })
      .limit(25);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const candidates = [];
    for (const row of rows ?? []) {
      if (row.is_demo === true) continue;
      const closure = await isPriorEnrollmentClosed(auth.admin, row.id as string);
      if (!closure.closed) continue;
      candidates.push({
        id: row.id as string,
        fullName: (row.full_name as string | null) ?? null,
        contactEmail: (row.contact_email as string | null) ?? null,
        dateOfBirth: (row.date_of_birth as string | null) ?? null,
        archivedAt: (row.archived_at as string | null) ?? null,
        outcomeLabel: closure.outcomeLabel,
        createdAt: (row.created_at as string | null) ?? null,
      });
    }

    return NextResponse.json({ candidates: candidates.slice(0, 12) });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/prior-enrollment");
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id: clientId } = await context.params;
    const auth = await assertClientProfileAccess(clientId, true);
    if (!canLinkPriorEnrollment(auth.role)) {
      return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
    }

    const body = (await request.json()) as { priorClientId?: string | null };
    const priorClientId =
      body.priorClientId === undefined
        ? null
        : body.priorClientId === null || body.priorClientId === ""
          ? null
          : String(body.priorClientId).trim();

    const result = await setClientPriorEnrollmentLink(auth.admin, {
      clientId,
      priorClientId,
      actorUserId: auth.session.effectiveUserId,
      requireClosedPrior: true,
      isPriorClosed: async (id) => {
        const closure = await isPriorEnrollmentClosed(auth.admin, id);
        if (closure.closed) return { closed: true };
        return { closed: false, error: closure.error };
      },
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      priorClientId: result.to,
      from: result.from,
    });
  } catch (error) {
    return await jsonClientProfileError(error, "api/clients/prior-enrollment");
  }
}
