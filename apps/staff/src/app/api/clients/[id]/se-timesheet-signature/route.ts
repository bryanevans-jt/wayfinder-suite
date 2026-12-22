import { createServerClient } from "@wayfinder/supabase";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  USER_FACING_AUTH_REQUIRED,
  USER_FACING_FORBIDDEN,
} from "@wayfinder/supabase/error-log";
import { isGvraSeFormsEffective } from "@wayfinder/supabase/gvra-se-activity";
import {
  canAllowSeTimesheetEmailSigning,
  formatSeTimesheetSignatureDate,
  loadSeTimesheetEmailSigningAllowed,
  loadSeTimesheetSignature,
  normalizeSeTimesheetServiceMonth,
  upsertSeTimesheetSignature,
} from "@wayfinder/supabase/gvra-se-timesheet-signatures";
import {
  currentServiceMonthStart,
  serviceMonthStartFromYmd,
} from "@wayfinder/supabase/ijp-billing-eligibility";
import { assertNotPreviewMutation, getAppSession } from "@wayfinder/supabase/preview-server";
import { regenerateSeTimesheetDriveIfNeeded } from "@/lib/se-timesheet-regenerate";
import { canAccessSeTimesheetSignature } from "@/lib/se-timesheet-signature-access";
import { NextResponse } from "next/server";

type Ctx = { params: Promise<{ id: string }> };

async function fieldSession() {
  const session = await getAppSession();
  if (!session) return null;
  const supabase = await createServerClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", session.actorUserId)
    .maybeSingle();
  if (!profile?.is_active) return null;
  const role = session.isPreviewing
    ? session.effectiveRole
    : (profile.role as string | null);
  if (!role) return null;
  return { session, role, userId: session.effectiveUserId };
}

function monthLabel(monthStart: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
    }).format(new Date(`${monthStart.slice(0, 10)}T12:00:00`));
  } catch {
    return monthStart.slice(0, 7);
  }
}

function availableSeSignatureMonths(now = new Date()): Array<{
  serviceMonth: string;
  serviceMonthLabel: string;
}> {
  const current = currentServiceMonthStart(now);
  const [y, m] = current.split("-").map(Number);
  const priorDate = new Date(Date.UTC(y, m - 2, 1, 12, 0, 0));
  const prior = serviceMonthStartFromYmd(
    `${priorDate.getUTCFullYear()}-${String(priorDate.getUTCMonth() + 1).padStart(2, "0")}-01`
  );
  const months: string[] = [current, prior].filter((month) =>
    isGvraSeFormsEffective(month)
  );
  // Before Jan 2027, still surface the first eligible month so team members can prepare.
  if (months.length === 0) {
    months.push("2027-01-01");
  }
  return [...new Set(months)].map((serviceMonth) => ({
    serviceMonth,
    serviceMonthLabel: monthLabel(serviceMonth),
  }));
}

export async function GET(request: Request, ctx: Ctx) {
  const { id: clientId } = await ctx.params;
  const auth = await fieldSession();
  if (!auth) {
    return NextResponse.json({ error: USER_FACING_AUTH_REQUIRED }, { status: 401 });
  }

  const admin = createServiceRoleClient();
  const allowed = await canAccessSeTimesheetSignature(admin, {
    role: auth.role,
    userId: auth.userId,
    clientId,
  });
  if (!allowed) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const monthParam = new URL(request.url).searchParams.get("month")?.trim() || null;
  const requested = monthParam ? normalizeSeTimesheetServiceMonth(monthParam) : null;
  const availableMonths = availableSeSignatureMonths();
  const defaultMonth =
    availableMonths[0]?.serviceMonth ??
    (isGvraSeFormsEffective(currentServiceMonthStart())
      ? currentServiceMonthStart()
      : null);

  const serviceMonth =
    (requested && isGvraSeFormsEffective(requested) ? requested : null) || defaultMonth;

  if (!serviceMonth) {
    return NextResponse.json({
      status: null,
      canAllowEmailSigning: canAllowSeTimesheetEmailSigning(auth.role),
      message: "SE timesheet signatures apply to January 2027 and later.",
    });
  }

  const row = await loadSeTimesheetSignature(admin, clientId, serviceMonth);
  const emailSigningAllowed = await loadSeTimesheetEmailSigningAllowed(
    admin,
    clientId,
    serviceMonth
  );

  return NextResponse.json({
    status: {
      serviceMonth,
      serviceMonthLabel: monthLabel(serviceMonth),
      availableMonths,
      hasParticipantSignature: Boolean(row?.participant_signature_data_url),
      hasGuardianSignature: Boolean(row?.guardian_signature_data_url),
      participantSignedAt: row?.participant_signed_at ?? null,
      participantSignedAtDate: formatSeTimesheetSignatureDate(row?.participant_signed_at),
      guardianSignedAt: row?.guardian_signed_at ?? null,
      guardianSignedAtDate: formatSeTimesheetSignatureDate(row?.guardian_signed_at),
      timesheetDriveFileId: row?.timesheet_drive_file_id ?? null,
      emailSigningAllowed,
    },
    canAllowEmailSigning: canAllowSeTimesheetEmailSigning(auth.role),
  });
}

export async function POST(request: Request, ctx: Ctx) {
  await assertNotPreviewMutation();
  const { id: clientId } = await ctx.params;
  const auth = await fieldSession();
  if (!auth) {
    return NextResponse.json({ error: USER_FACING_AUTH_REQUIRED }, { status: 401 });
  }

  const admin = createServiceRoleClient();
  const allowed = await canAccessSeTimesheetSignature(admin, {
    role: auth.role,
    userId: auth.userId,
    clientId,
  });
  if (!allowed) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const body = (await request.json()) as {
    serviceMonth?: string;
    participantSignatureDataUrl?: string;
    guardianSignatureDataUrl?: string | null;
    clearGuardian?: boolean;
  };

  const serviceMonth = normalizeSeTimesheetServiceMonth(body.serviceMonth ?? "");
  if (!serviceMonth || !isGvraSeFormsEffective(serviceMonth)) {
    return NextResponse.json(
      { error: "SE timesheet signatures require a service month of January 2027 or later." },
      { status: 400 }
    );
  }

  if (!body.participantSignatureDataUrl?.startsWith("data:image/")) {
    return NextResponse.json(
      { error: "Participant signature is required." },
      { status: 400 }
    );
  }

  try {
    const { row, needsDriveRegenerate } = await upsertSeTimesheetSignature(admin, {
      clientId,
      serviceMonth,
      signedBy: auth.userId,
      participantSignatureDataUrl: body.participantSignatureDataUrl,
      guardianSignatureDataUrl: body.guardianSignatureDataUrl,
      clearGuardian: body.clearGuardian,
    });

    let regenerate = null;
    if (needsDriveRegenerate) {
      regenerate = await regenerateSeTimesheetDriveIfNeeded(admin, {
        clientId,
        serviceMonth,
        signatureRow: row,
      });
    }

    return NextResponse.json({
      ok: true,
      serviceMonth,
      participantSignedAtDate: formatSeTimesheetSignatureDate(row.participant_signed_at),
      guardianSignedAtDate: formatSeTimesheetSignatureDate(row.guardian_signed_at),
      needsDriveRegenerate,
      regenerate,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not save signature." },
      { status: 400 }
    );
  }
}
