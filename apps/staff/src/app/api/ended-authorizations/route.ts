import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { loadEndedAuthorizations } from "@wayfinder/supabase/ended-authorizations-data";
import {
  canHideEndedAuthorization,
  canManageEndedAuthorizationMeta,
  canViewEndedAuthorizationsPage,
  endedAuthorizationsIncludeHiddenAllowed,
  type EndedAuthorizationTab,
} from "@wayfinder/supabase/ended-authorizations";
import { getAppSession, assertNotPreviewMutation } from "@wayfinder/supabase/preview-server";
import { isMissingSchemaError } from "@wayfinder/supabase/schema-fallback";
import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const session = await getAppSession();
  if (!session || !canViewEndedAuthorizationsPage(session.effectiveRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sp = request.nextUrl.searchParams;
  const tabParam = (sp.get("tab") ?? "ended").trim().toLowerCase();
  const tab: EndedAuthorizationTab = tabParam === "expiring" ? "expiring" : "ended";
  const includeHidden = endedAuthorizationsIncludeHiddenAllowed(
    session.effectiveRole,
    sp.get("includeHidden")
  );

  try {
    const admin = createServiceRoleClient();
    const payload = await loadEndedAuthorizations(admin, { tab, includeHidden });
    return NextResponse.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load ended authorizations";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Hide/unhide or set/clear renewal requested. */
export async function POST(request: NextRequest) {
  const session = await getAppSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await assertNotPreviewMutation();
  } catch {
    return NextResponse.json({ error: "Exit preview to make changes." }, { status: 403 });
  }

  const body = (await request.json()) as {
    action?: "hide" | "unhide" | "renewal_request" | "renewal_clear";
    clientId?: string;
    authorizationId?: string;
    notes?: string;
  };

  const action = body.action;
  const clientId = (body.clientId ?? "").trim();
  const authorizationId = (body.authorizationId ?? "").trim();
  if (!action || !authorizationId) {
    return NextResponse.json({ error: "action and authorizationId required" }, { status: 400 });
  }

  const role = session.effectiveRole;
  const isHideAction = action === "hide" || action === "unhide";
  const isRenewalAction = action === "renewal_request" || action === "renewal_clear";
  if (isHideAction && !canHideEndedAuthorization(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (isRenewalAction && !canManageEndedAuthorizationMeta(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!isHideAction && !isRenewalAction) {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  const admin = createServiceRoleClient();

  try {
    if (action === "hide") {
      if (!clientId) {
        return NextResponse.json({ error: "clientId required to hide" }, { status: 400 });
      }
      const { error } = await admin.from("ended_authorization_view_hides").upsert(
        {
          client_id: clientId,
          hidden_authorization_id: authorizationId,
          hidden_by: session.effectiveUserId,
          hidden_at: new Date().toISOString(),
        },
        { onConflict: "client_id" }
      );
      if (error) {
        if (isMissingSchemaError(error.message)) {
          return NextResponse.json(
            {
              error:
                "Hides require migration supabase/migrations/20261211120000_ended_authorization_tracking.sql",
            },
            { status: 503 }
          );
        }
        throw new Error(error.message);
      }
      return NextResponse.json({ ok: true });
    }

    if (action === "unhide") {
      if (!clientId) {
        return NextResponse.json({ error: "clientId required to unhide" }, { status: 400 });
      }
      const { error } = await admin
        .from("ended_authorization_view_hides")
        .delete()
        .eq("client_id", clientId);
      if (error) {
        if (isMissingSchemaError(error.message)) {
          return NextResponse.json(
            {
              error:
                "Hides require migration supabase/migrations/20261211120000_ended_authorization_tracking.sql",
            },
            { status: 503 }
          );
        }
        throw new Error(error.message);
      }
      return NextResponse.json({ ok: true });
    }

    if (action === "renewal_request") {
      const { error } = await admin.from("authorization_renewal_requests").upsert(
        {
          authorization_id: authorizationId,
          requested_by: session.effectiveUserId,
          requested_at: new Date().toISOString(),
          notes: (body.notes ?? "").trim() || null,
        },
        { onConflict: "authorization_id" }
      );
      if (error) {
        if (isMissingSchemaError(error.message)) {
          return NextResponse.json(
            {
              error:
                "Renewal tracking requires migration supabase/migrations/20261211120000_ended_authorization_tracking.sql",
            },
            { status: 503 }
          );
        }
        throw new Error(error.message);
      }
      return NextResponse.json({ ok: true });
    }

    if (action === "renewal_clear") {
      const { error } = await admin
        .from("authorization_renewal_requests")
        .delete()
        .eq("authorization_id", authorizationId);
      if (error) {
        if (isMissingSchemaError(error.message)) {
          return NextResponse.json(
            {
              error:
                "Renewal tracking requires migration supabase/migrations/20261211120000_ended_authorization_tracking.sql",
            },
            { status: 503 }
          );
        }
        throw new Error(error.message);
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not update";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
