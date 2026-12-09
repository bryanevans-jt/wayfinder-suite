import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  canManageAuthorizationCompletion,
  markClientAuthorizationComplete,
  undoClientAuthorizationComplete,
} from "@wayfinder/supabase/authorization-completion";
import {
  respondWithLoggedError,
  USER_FACING_AUTH_REQUIRED,
  USER_FACING_FORBIDDEN,
} from "@wayfinder/supabase/error-log";
import { assertNotPreviewMutation, getAppSession } from "@wayfinder/supabase/preview-server";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string; authId: string }> };

/**
 * Accounts / admin tier only: mark an authorization service-complete or undo.
 * Does not archive, change stage, or remove assignments.
 */
export async function POST(request: Request, context: RouteContext) {
  const route = "api/clients/[id]/authorizations/[authId]/complete";
  const session = await getAppSession();
  if (!session) {
    return NextResponse.json({ error: USER_FACING_AUTH_REQUIRED }, { status: 401 });
  }
  if (!canManageAuthorizationCompletion(session.effectiveRole)) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  try {
    await assertNotPreviewMutation();
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Read-only preview" },
      { status: 403 }
    );
  }

  const { id: clientId, authId } = await context.params;
  let body: { action?: string };
  try {
    body = (await request.json()) as { action?: string };
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const action = (body.action ?? "").trim().toLowerCase();
  if (action !== "complete" && action !== "undo") {
    return NextResponse.json({ error: "action must be complete or undo" }, { status: 400 });
  }

  const actor = { userId: session.effectiveUserId, userRole: session.effectiveRole };

  try {
    const admin = createServiceRoleClient();
    const { data: row, error: loadErr } = await admin
      .from("client_authorizations")
      .select("id, client_id, completed_at, end_date")
      .eq("id", authId)
      .maybeSingle();

    if (loadErr) {
      if (/completed_at/i.test(loadErr.message) || /does not exist|schema cache/i.test(loadErr.message)) {
        return NextResponse.json(
          {
            error:
              "Authorization completion requires migration 20261209220000_client_authorization_completion.sql.",
            migrationRequired: true,
          },
          { status: 503 }
        );
      }
      throw new Error(loadErr.message);
    }
    if (!row || row.client_id !== clientId) {
      return NextResponse.json({ error: "Authorization not found." }, { status: 404 });
    }

    if (action === "complete") {
      if (row.completed_at) {
        return NextResponse.json({ ok: true, unchanged: true });
      }
      if (!(row.end_date as string | null)?.trim()) {
        return NextResponse.json(
          { error: "Only authorizations with an end date can be marked complete." },
          { status: 400 }
        );
      }
      const result = await markClientAuthorizationComplete(admin, {
        authorizationId: authId,
        actorUserId: session.effectiveUserId,
        source: "manual",
      });
      if ("error" in result) {
        return NextResponse.json(
          { error: result.error, migrationRequired: result.migrationRequired },
          { status: result.migrationRequired ? 503 : 400 }
        );
      }
      return NextResponse.json({ ok: true, action: "complete" });
    }

    if (!row.completed_at) {
      return NextResponse.json({ ok: true, unchanged: true });
    }
    const result = await undoClientAuthorizationComplete(admin, {
      authorizationId: authId,
      actorUserId: session.effectiveUserId,
    });
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error, migrationRequired: result.migrationRequired },
        { status: result.migrationRequired ? 503 : 400 }
      );
    }
    return NextResponse.json({ ok: true, action: "undo" });
  } catch (err) {
    return respondWithLoggedError("staff", route, err, actor);
  }
}
