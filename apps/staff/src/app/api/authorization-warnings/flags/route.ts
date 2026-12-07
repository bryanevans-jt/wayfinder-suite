import { createServerClient } from "@wayfinder/supabase";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  authorizationWarningListLabel,
  authorizationWarningTone,
  syncAuthorizationWarningsForClients,
} from "@wayfinder/supabase/authorization-warnings";
import { clientExcludedFromAuthorizationActiveSurfaces } from "@wayfinder/supabase/client-authorizations";
import {
  USER_FACING_AUTH_REQUIRED,
  USER_FACING_FORBIDDEN,
} from "@wayfinder/supabase/error-log";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import {
  isAdminTierRole,
  isFieldSpecialistRole,
  isSupervisorRole,
} from "@wayfinder/supabase/roles";
import { IJP_SIGNATURE_FLAGS_MAX_CLIENT_IDS } from "@/lib/ijp-signature-flags-rate-limit";
import { NextResponse } from "next/server";

export type AuthorizationWarningFlag = {
  label: string;
  tone: "none" | "info" | "warn" | "alert";
};

/**
 * Soft authorization-warning badges for portal / caseload lists.
 * Also runs deduped ES/TS notifications when thresholds are newly crossed.
 */
export async function POST(request: Request) {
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
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const role = session.isPreviewing ? session.effectiveRole : (profile.role as string);
  if (!isAdminTierRole(role) && !isSupervisorRole(role) && !isFieldSpecialistRole(role)) {
    return NextResponse.json({ error: USER_FACING_FORBIDDEN }, { status: 403 });
  }

  const body = (await request.json()) as { clientIds?: string[] };
  const clientIds = [...new Set((body.clientIds ?? []).filter(Boolean))].slice(
    0,
    IJP_SIGNATURE_FLAGS_MAX_CLIENT_IDS
  );
  if (clientIds.length === 0) {
    return NextResponse.json({ flags: {} satisfies Record<string, AuthorizationWarningFlag> });
  }

  const admin = createServiceRoleClient();
  type FlagClientRow = {
    id: string;
    full_name: string | null;
    authorized_hours: number | null;
    authorization_end_date: string | null;
    current_service_id: string | null;
    archived_at?: string | null;
    intake_status?: string | null;
    is_demo?: boolean | null;
  };

  const firstClients = await admin
    .from("clients")
    .select(
      "id, full_name, authorized_hours, authorization_end_date, current_service_id, archived_at, intake_status, is_demo"
    )
    .in("id", clientIds);

  if (
    firstClients.error &&
    /authorized_hours|authorization_end_date/i.test(firstClients.error.message)
  ) {
    return NextResponse.json({ flags: {} });
  }

  let clientRows: FlagClientRow[] = [];
  if (firstClients.error?.message.includes("is_demo")) {
    const fallback = await admin
      .from("clients")
      .select(
        "id, full_name, authorized_hours, authorization_end_date, current_service_id, archived_at, intake_status"
      )
      .in("id", clientIds);
    if (fallback.error) {
      return NextResponse.json({ error: fallback.error.message }, { status: 500 });
    }
    clientRows = (fallback.data ?? []) as FlagClientRow[];
  } else if (firstClients.error) {
    return NextResponse.json({ error: firstClients.error.message }, { status: 500 });
  } else {
    clientRows = (firstClients.data ?? []) as FlagClientRow[];
  }

  const eligibleRows = clientRows.filter(
    (row) =>
      !clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: row.archived_at ?? null,
        intakeStatus: row.intake_status ?? null,
        isDemo: row.is_demo ?? null,
      })
  );

  const serviceIds = [
    ...new Set(
      eligibleRows
        .map((r) => r.current_service_id as string | null)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const serviceNameById = new Map<string, string>();
  if (serviceIds.length > 0) {
    const { data: services } = await admin.from("services").select("id, name").in("id", serviceIds);
    for (const s of services ?? []) {
      serviceNameById.set(s.id as string, s.name as string);
    }
  }

  const evaluations = await syncAuthorizationWarningsForClients(
    admin,
    eligibleRows.map((row) => ({
      id: row.id as string,
      authorized_hours:
        row.authorized_hours == null ? null : Number(row.authorized_hours),
      authorization_end_date: (row.authorization_end_date as string | null) ?? null,
      serviceName: serviceNameById.get(row.current_service_id as string) ?? null,
      displayName: (row.full_name as string | null) ?? null,
    })),
    { notify: !session.isPreviewing }
  );

  const flags: Record<string, AuthorizationWarningFlag> = {};
  for (const [clientId, evaluation] of evaluations) {
    const label = authorizationWarningListLabel(evaluation);
    if (!label) continue;
    flags[clientId] = {
      label,
      tone: authorizationWarningTone(evaluation),
    };
  }

  return NextResponse.json({ flags });
}
