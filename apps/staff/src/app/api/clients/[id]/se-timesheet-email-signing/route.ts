import { createServerClient } from "@wayfinder/supabase";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  USER_FACING_AUTH_REQUIRED,
  USER_FACING_FORBIDDEN,
} from "@wayfinder/supabase/error-log";
import {
  canAllowSeTimesheetEmailSigning,
  normalizeSeTimesheetServiceMonth,
  setSeTimesheetEmailSigningAllowance,
} from "@wayfinder/supabase/gvra-se-timesheet-signatures";
import { assertNotPreviewMutation, getAppSession } from "@wayfinder/supabase/preview-server";
import { canAccessSeTimesheetSignature } from "@/lib/se-timesheet-signature-access";
import { NextResponse } from "next/server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Super Admin only. Body: `{ serviceMonth, allowed: boolean }`.
 * Allowing emailed signing does NOT send any email.
 */
export async function POST(request: Request, ctx: Ctx) {
  await assertNotPreviewMutation();
  const { id: clientId } = await ctx.params;

  const session = await getAppSession();
  if (!session) {
    return NextResponse.json({ error: USER_FACING_AUTH_REQUIRED }, { status: 401 });
  }

  const supabase = await createServerClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", session.actorUserId)
    .maybeSingle();
  if (!profile?.is_active) {
    return NextResponse.json({ error: USER_FACING_AUTH_REQUIRED }, { status: 401 });
  }

  const role = session.isPreviewing
    ? session.effectiveRole
    : (profile.role as string | null);
  if (!role || !canAllowSeTimesheetEmailSigning(role)) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const admin = createServiceRoleClient();
  const allowedClient = await canAccessSeTimesheetSignature(admin, {
    role,
    userId: session.effectiveUserId,
    clientId,
  });
  if (!allowedClient) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const body = (await request.json()) as {
    serviceMonth?: string;
    allowed?: boolean;
  };

  const serviceMonth = normalizeSeTimesheetServiceMonth(body.serviceMonth ?? "");
  if (!serviceMonth) {
    return NextResponse.json({ error: "Valid serviceMonth is required." }, { status: 400 });
  }
  if (typeof body.allowed !== "boolean") {
    return NextResponse.json({ error: "allowed must be a boolean." }, { status: 400 });
  }

  try {
    const result = await setSeTimesheetEmailSigningAllowance(admin, {
      clientId,
      serviceMonth,
      allowed: body.allowed,
      allowedBy: session.effectiveUserId,
    });
    return NextResponse.json({
      ok: true,
      serviceMonth,
      allowed: result.allowed,
      // Explicit: this endpoint never sends email.
      emailSent: false,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not update email signing allowance." },
      { status: 400 }
    );
  }
}
