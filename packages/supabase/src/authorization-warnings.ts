/**
 * Soft authorization warnings — server sync + notify.
 * Pure / client-safe helpers live in authorization-warnings-shared.ts.
 *
 * Data-driven: blank hours + blank end date → no warnings for any service.
 * Filled hours/end date are evaluated for any named service (IJP thresholds when IJP).
 *
 * Billed hours: IJP Billing half-hour round-half-up per billable ES time entry,
 * summed across the enrollment (includes GVRA allowance; not ceil'd like invoice packets).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClientBillableEntry } from "./client-billable";
import {
  AUTHORIZATION_BILLED_HOURS_FLOOR_YMD,
  sumAuthorizationBilledHoursFromEntries,
} from "./authorization-billed-hours";
export {
  AUTHORIZATION_BILLED_HOURS_FLOOR_YMD,
  authorizationBilledHoursCountStartYmd,
  formatAuthorizationHoursUsageLine,
  sumAuthorizationBilledHoursFromEntries,
} from "./authorization-billed-hours";
import { authorizationEndedYesterdayOrEarlier } from "./authorization-warnings-ended-helpers";
import { notifyUser } from "./notify-user";
import {
  clientExcludedFromAuthorizationActiveSurfaces,
  loadAuthorizationBilledHoursForPeriod,
  loadAuthorizationEndedNotificationState,
  upsertAuthorizationEndedNotificationState,
  type ClientAuthorizationRow,
} from "./client-authorizations";
import { isMissingSchemaError } from "./schema-fallback";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "./staff-time-clock-shared";
import {
  AUTH_WARNING_KIND_APPROACHING,
  AUTH_WARNING_KIND_EARLY,
  AUTH_WARNING_KIND_END_DATE,
  AUTH_WARNING_KIND_EXCEEDED,
  evaluateAuthorizationWarnings,
  type AuthorizationWarningEvaluation,
  type AuthorizationWarningKind,
} from "./authorization-warnings-shared";

export * from "./authorization-warnings-shared";

export type AuthorizationWarningStateRow = {
  client_id: string;
  auth_fingerprint: string;
  notified_early: boolean;
  notified_approaching: boolean;
  notified_exceeded: boolean;
  notified_end_date_passed: boolean;
};

type TimeEntryRow = ClientBillableEntry & {
  client_id?: string;
  status?: string | null;
  service_activity_types?:
    | { code?: string | null; counts_toward_client_billable?: boolean | null }
    | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
    | null;
};

export async function loadAuthorizationBilledHoursByClient(
  admin: SupabaseClient,
  clientIds: string[]
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(clientIds.filter(Boolean))];
  for (const id of ids) out.set(id, 0);
  if (ids.length === 0) return out;

  const { data, error } = await admin
    .from("es_time_entries")
    .select(
      `client_id, duration_minutes, flags, client_present, delivery_mode, status,
       service_activity_types ( code, counts_toward_client_billable )`
    )
    .in("client_id", ids)
    .gte("service_date", AUTHORIZATION_BILLED_HOURS_FLOOR_YMD)
    .neq("status", "rejected");

  if (error) {
    console.error("loadAuthorizationBilledHoursByClient:", error.message);
    return out;
  }

  const byClient = new Map<string, TimeEntryRow[]>();
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    const list = byClient.get(clientId) ?? [];
    list.push(row as TimeEntryRow);
    byClient.set(clientId, list);
  }
  for (const [clientId, entries] of byClient) {
    out.set(clientId, sumAuthorizationBilledHoursFromEntries(entries));
  }
  return out;
}

async function loadWarningState(
  admin: SupabaseClient,
  clientId: string
): Promise<AuthorizationWarningStateRow | null> {
  const { data, error } = await admin
    .from("client_authorization_warning_state")
    .select(
      "client_id, auth_fingerprint, notified_early, notified_approaching, notified_exceeded, notified_end_date_passed"
    )
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error.message)) return null;
    console.error("loadWarningState:", error.message);
    return null;
  }
  if (!data) return null;
  return {
    client_id: data.client_id as string,
    auth_fingerprint: data.auth_fingerprint as string,
    notified_early: Boolean(data.notified_early),
    notified_approaching: Boolean(data.notified_approaching),
    notified_exceeded: Boolean(data.notified_exceeded),
    notified_end_date_passed: Boolean(data.notified_end_date_passed),
  };
}

async function upsertWarningState(
  admin: SupabaseClient,
  row: AuthorizationWarningStateRow
): Promise<void> {
  const { error } = await admin.from("client_authorization_warning_state").upsert(
    {
      client_id: row.client_id,
      auth_fingerprint: row.auth_fingerprint,
      notified_early: row.notified_early,
      notified_approaching: row.notified_approaching,
      notified_exceeded: row.notified_exceeded,
      notified_end_date_passed: row.notified_end_date_passed,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "client_id" }
  );
  if (error && !isMissingSchemaError(error.message)) {
    console.error("upsertWarningState:", error.message);
  }
}

async function loadAssignedEsUserId(
  admin: SupabaseClient,
  clientId: string
): Promise<string | null> {
  const { data, error } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("loadAssignedEsUserId:", error.message);
    return null;
  }
  return (data?.es_user_id as string | null) ?? null;
}

function notificationPayloadForKind(
  kind: AuthorizationWarningKind,
  opts: {
    clientId: string;
    clientName: string;
    evaluation: AuthorizationWarningEvaluation;
  }
): { kind: string; title: string; body: string; link_path: string; metadata: Record<string, unknown> } {
  const link_path = `/dashboard/clients/${opts.clientId}`;
  const fingerprint = opts.evaluation.fingerprint;
  const baseMeta = {
    clientId: opts.clientId,
    authFingerprint: fingerprint,
    warningKind: kind,
  };
  if (kind === "early") {
    return {
      kind: AUTH_WARNING_KIND_EARLY,
      title: `Authorization watch: ${opts.clientName}`,
      body: `${opts.clientName} has ${opts.evaluation.billedHours} billed hours of ${opts.evaluation.authorizedHours} authorized (early soft warning).`,
      link_path,
      metadata: baseMeta,
    };
  }
  if (kind === "approaching") {
    return {
      kind: AUTH_WARNING_KIND_APPROACHING,
      title: `Authorization nearly used: ${opts.clientName}`,
      body: `${opts.clientName} has ${opts.evaluation.billedHours} billed hours of ${opts.evaluation.authorizedHours} authorized (approaching soft warning).`,
      link_path,
      metadata: baseMeta,
    };
  }
  if (kind === "exceeded") {
    return {
      kind: AUTH_WARNING_KIND_EXCEEDED,
      title: `Authorization exceeded: ${opts.clientName}`,
      body: `${opts.clientName} has ${opts.evaluation.billedHours} billed hours above the authorized ${opts.evaluation.authorizedHours} (soft warning — not blocked).`,
      link_path,
      metadata: baseMeta,
    };
  }
  return {
    kind: AUTH_WARNING_KIND_END_DATE,
    title: `Authorization ended: ${opts.clientName}`,
    body: `${opts.clientName}'s authorization ended on ${opts.evaluation.authorizationEndDate}. New contact logs are paused until a new authorization is added.`,
    link_path,
    metadata: baseMeta,
  };
}

/**
 * Evaluate warnings for one client and notify the assigned ES/TS once per
 * threshold for the current authorization fingerprint. Soft warnings only.
 */
export async function syncClientAuthorizationWarnings(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    authorizedHours: number | null | undefined;
    authorizationEndDate?: string | null;
    authorizationStartDate?: string | null;
    authorizationId?: string | null;
    serviceName?: string | null;
    clientName?: string | null;
    billedHours?: number;
    todayYmd?: string;
    /** When false, only evaluate (no notify / state writes). Default true. */
    notify?: boolean;
  }
): Promise<AuthorizationWarningEvaluation> {
  const todayYmd =
    opts.todayYmd ?? localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
  let billedHours = opts.billedHours;
  if (billedHours == null) {
    const start = (opts.authorizationStartDate ?? "").trim().slice(0, 10);
    if (start) {
      const period = await loadAuthorizationBilledHoursForPeriod(admin, {
        clientId: opts.clientId,
        startDate: start,
        endDate: opts.authorizationEndDate ?? null,
      });
      billedHours = period.billedHours;
    } else {
      billedHours =
        (await loadAuthorizationBilledHoursByClient(admin, [opts.clientId])).get(opts.clientId) ?? 0;
    }
  }

  const evaluation = evaluateAuthorizationWarnings({
    authorizedHours: opts.authorizedHours,
    authorizationEndDate: opts.authorizationEndDate,
    billedHours,
    serviceName: opts.serviceName,
    todayYmd,
    authorizationId: opts.authorizationId,
  });

  if (!evaluation.applicable || !evaluation.fingerprint || opts.notify === false) {
    return evaluation;
  }

  const esUserId = await loadAssignedEsUserId(admin, opts.clientId);
  if (!esUserId) return evaluation;

  const existing = await loadWarningState(admin, opts.clientId);
  const fingerprintChanged =
    !existing || existing.auth_fingerprint !== evaluation.fingerprint;
  let state: AuthorizationWarningStateRow = fingerprintChanged
    ? {
        client_id: opts.clientId,
        auth_fingerprint: evaluation.fingerprint,
        notified_early: false,
        notified_approaching: false,
        notified_exceeded: false,
        notified_end_date_passed: false,
      }
    : { ...existing! };

  const clientName = (opts.clientName ?? "").trim() || "Client";
  const pending: AuthorizationWarningKind[] = [];
  const thresholds = evaluation.thresholds;
  // Notify once for every threshold that has been crossed (including when billed
  // jumps over early into approaching/exceeded in one step).
  if (thresholds) {
    if (
      thresholds.earlyAt > 0 &&
      evaluation.billedHours >= thresholds.earlyAt &&
      !state.notified_early
    ) {
      pending.push("early");
    }
    if (
      thresholds.approachingAt > 0 &&
      evaluation.billedHours >= thresholds.approachingAt &&
      !state.notified_approaching
    ) {
      pending.push("approaching");
    }
    if (evaluation.billedHours > thresholds.exceededAbove && !state.notified_exceeded) {
      pending.push("exceeded");
    }
  }
  if (evaluation.endDatePassed && !state.notified_end_date_passed) {
    pending.push("end_date_passed");
  }

  for (const kind of pending) {
    const payload = notificationPayloadForKind(kind, {
      clientId: opts.clientId,
      clientName,
      evaluation,
    });
    await notifyUser(admin, {
      userId: esUserId,
      app: "staff",
      kind: payload.kind,
      title: payload.title,
      body: payload.body,
      link_path: payload.link_path,
      metadata: payload.metadata,
    });
    if (kind === "early") state.notified_early = true;
    if (kind === "approaching") state.notified_approaching = true;
    if (kind === "exceeded") state.notified_exceeded = true;
    if (kind === "end_date_passed") state.notified_end_date_passed = true;
  }

  // Persist when auth fields changed (reset) or when new thresholds were notified.
  if (fingerprintChanged || pending.length > 0) {
    await upsertWarningState(admin, state);
  }
  return evaluation;
}

export type ClientAuthWarningInput = {
  id: string;
  authorized_hours?: number | null;
  authorization_end_date?: string | null;
  authorizationStartDate?: string | null;
  authorizationId?: string | null;
  serviceName?: string | null;
  displayName?: string | null;
};

/**
 * Batch evaluate (+ optional notify) for caseload / cron. Skips clients with
 * null authorized_hours entirely.
 */
export async function syncAuthorizationWarningsForClients(
  admin: SupabaseClient,
  clients: ClientAuthWarningInput[],
  opts?: { notify?: boolean; todayYmd?: string }
): Promise<Map<string, AuthorizationWarningEvaluation>> {
  const results = new Map<string, AuthorizationWarningEvaluation>();
  const todayYmd =
    opts?.todayYmd ?? localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
  const notify = opts?.notify !== false;

  // Any service with hours and/or end date may warn; blanks stay out.
  const candidates = clients.filter(
    (c) => c.authorized_hours != null || (c.authorization_end_date ?? "").trim()
  );

  for (const client of candidates) {
    const evaluation = await syncClientAuthorizationWarnings(admin, {
      clientId: client.id,
      authorizedHours: client.authorized_hours,
      authorizationEndDate: client.authorization_end_date,
      authorizationStartDate: client.authorizationStartDate,
      authorizationId: client.authorizationId,
      serviceName: client.serviceName,
      clientName: client.displayName,
      todayYmd,
      notify,
    });
    results.set(client.id, evaluation);
  }

  for (const client of clients) {
    if (results.has(client.id)) continue;
    results.set(
      client.id,
      evaluateAuthorizationWarnings({
        authorizedHours: client.authorized_hours,
        authorizationEndDate: client.authorization_end_date,
        billedHours: 0,
        serviceName: client.serviceName,
        todayYmd,
      })
    );
  }

  return results;
}

async function loadActiveAccountantUserIds(admin: SupabaseClient): Promise<string[]> {
  const { data, error } = await admin
    .from("profiles")
    .select("id")
    .eq("role", "accountant")
    .eq("is_active", true);
  if (error) {
    console.error("loadActiveAccountantUserIds:", error.message);
    return [];
  }
  return (data ?? []).map((r) => r.id as string);
}

/**
 * Notify assigned ES/TS and accountants once per ended authorization row.
 */
export async function notifyEndedAuthorizationIfNeeded(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    clientName: string;
    authorization: ClientAuthorizationRow;
    serviceName: string | null;
    todayYmd: string;
    notify?: boolean;
    /** When provided, skip archived/discarded/demo without an extra round-trip. */
    clientVisibility?: {
      archivedAt?: string | null;
      intakeStatus?: string | null;
      isDemo?: boolean | null;
    };
  }
): Promise<boolean> {
  if (opts.notify === false) return false;
  if (!authorizationEndedYesterdayOrEarlier(opts.authorization.end_date, opts.todayYmd)) {
    return false;
  }
  // Ended notifications are driven by end_date presence, not service type.
  void opts.serviceName;

  let visibility = opts.clientVisibility;
  if (!visibility) {
    const { data: clientRow } = await admin
      .from("clients")
      .select("archived_at, intake_status, is_demo")
      .eq("id", opts.clientId)
      .maybeSingle();
    visibility = {
      archivedAt: (clientRow?.archived_at as string | null) ?? null,
      intakeStatus: (clientRow?.intake_status as string | null) ?? null,
      isDemo: (clientRow?.is_demo as boolean | null) ?? null,
    };
  }
  if (
    clientExcludedFromAuthorizationActiveSurfaces({
      archivedAt: visibility.archivedAt,
      intakeStatus: visibility.intakeStatus,
      isDemo: visibility.isDemo,
    })
  ) {
    return false;
  }

  const authId = opts.authorization.id;
  let state = await loadAuthorizationEndedNotificationState(admin, authId);
  if (!state) {
    state = {
      authorization_id: authId,
      notified_field_specialist: false,
      notified_accountants: false,
    };
  }
  if (state.notified_field_specialist && state.notified_accountants) {
    return false;
  }

  const start = opts.authorization.start_date.slice(0, 10);
  const end = opts.authorization.end_date?.slice(0, 10) ?? null;
  const { billedHours, includedGvraReportAllowance } = await loadAuthorizationBilledHoursForPeriod(
    admin,
    {
      clientId: opts.clientId,
      startDate: start,
      endDate: end,
    }
  );

  const link_path = `/dashboard/clients/${opts.clientId}`;
  const authNumber = (opts.authorization.authorization_number ?? "").trim() || "—";
  const allowanceNote = includedGvraReportAllowance
    ? "GVRA 2.0 reporting hours are included in the total."
    : "GVRA 2.0 reporting hours are not included in the total.";

  if (!state.notified_field_specialist) {
    const esUserId = await loadAssignedEsUserId(admin, opts.clientId);
    const existing = await loadWarningState(admin, opts.clientId);
    const fingerprint = `${authId}|${opts.authorization.authorized_hours ?? -1}|${end ?? ""}`;
    const alreadyViaFingerprint =
      existing?.notified_end_date_passed && existing.auth_fingerprint === fingerprint;
    if (esUserId && !alreadyViaFingerprint) {
      await notifyUser(admin, {
        userId: esUserId,
        app: "staff",
        kind: AUTH_WARNING_KIND_END_DATE,
        title: `Authorization ended: ${opts.clientName}`,
        body: `${opts.clientName}'s authorization ended on ${end}. New contact logs are paused until a new authorization is added.`,
        link_path,
        metadata: {
          clientId: opts.clientId,
          authorizationId: authId,
          warningKind: "end_date_passed",
          authFingerprint: fingerprint,
        },
      });
      state.notified_field_specialist = true;
      await upsertWarningState(admin, {
        client_id: opts.clientId,
        auth_fingerprint: fingerprint,
        notified_early: existing?.notified_early ?? false,
        notified_approaching: existing?.notified_approaching ?? false,
        notified_exceeded: existing?.notified_exceeded ?? false,
        notified_end_date_passed: true,
      });
    } else if (alreadyViaFingerprint) {
      state.notified_field_specialist = true;
    }
  }

  if (!state.notified_accountants) {
    const accountants = await loadActiveAccountantUserIds(admin);
    const serviceLabel = (opts.serviceName ?? "Service").replace(/\s*\(GA\)\s*$/i, "").trim();
    const body = [
      `Client: ${opts.clientName}`,
      `Auth #: ${authNumber}`,
      `Service: ${serviceLabel}`,
      `Period: ${start} – ${end ?? "open"}`,
      `Total billed hours: ${billedHours}`,
      allowanceNote,
    ].join(" · ");
    for (const userId of accountants) {
      await notifyUser(admin, {
        userId,
        app: "staff",
        kind: "auth_ended_accountant",
        title: `Authorization ended: ${opts.clientName}`,
        body,
        link_path,
        metadata: {
          clientId: opts.clientId,
          authorizationId: authId,
        },
      });
    }
    state.notified_accountants = true;
  }

  await upsertAuthorizationEndedNotificationState(admin, state);
  return true;
}

/**
 * Cron helper: scan clients with authorizations for supported services.
 */
export async function runAuthorizationWarningsScan(
  admin: SupabaseClient,
  opts?: { todayYmd?: string; limit?: number }
): Promise<{ scanned: number; notifiedClients: number }> {
  const limit = opts?.limit ?? 500;
  const todayYmd =
    opts?.todayYmd ?? localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);

  let authRows: Array<Record<string, unknown>> | null = null;
  {
    const first = await admin
      .from("client_authorizations")
      .select(
        `id, client_id, authorization_number, service_id, start_date, end_date, authorized_hours,
         clients!inner ( id, full_name, archived_at, intake_status, current_service_id, is_demo ),
         services ( name )`
      )
      .is("clients.archived_at", null)
      .neq("clients.intake_status", "discarded")
      .limit(limit);

    if (first.error && isMissingSchemaError(first.error.message)) {
      return runAuthorizationWarningsScanLegacyClients(admin, { todayYmd, limit });
    }
    if (first.error?.message.includes("is_demo")) {
      const fallback = await admin
        .from("client_authorizations")
        .select(
          `id, client_id, authorization_number, service_id, start_date, end_date, authorized_hours,
           clients!inner ( id, full_name, archived_at, intake_status, current_service_id ),
           services ( name )`
        )
        .is("clients.archived_at", null)
        .neq("clients.intake_status", "discarded")
        .limit(limit);
      if (fallback.error && isMissingSchemaError(fallback.error.message)) {
        return runAuthorizationWarningsScanLegacyClients(admin, { todayYmd, limit });
      }
      if (fallback.error) throw new Error(fallback.error.message);
      authRows = (fallback.data ?? []) as Array<Record<string, unknown>>;
    } else if (first.error) {
      throw new Error(first.error.message);
    } else {
      authRows = (first.data ?? []) as Array<Record<string, unknown>>;
    }
  }

  const byClient = new Map<string, ClientAuthWarningInput>();
  let endedNotified = 0;

  for (const row of authRows ?? []) {
    const clientEmbed = row.clients as
      | {
          id: string;
          full_name: string | null;
          current_service_id: string | null;
          archived_at?: string | null;
          intake_status?: string | null;
          is_demo?: boolean | null;
        }
      | {
          id: string;
          full_name: string | null;
          current_service_id: string | null;
          archived_at?: string | null;
          intake_status?: string | null;
          is_demo?: boolean | null;
        }[]
      | null;
    const client = Array.isArray(clientEmbed) ? clientEmbed[0] ?? null : clientEmbed;
    if (!client?.id) continue;
    if (
      clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: client.archived_at,
        intakeStatus: client.intake_status,
        isDemo: client.is_demo,
      })
    ) {
      continue;
    }

    const serviceEmbed = row.services as { name?: string | null } | { name?: string | null }[] | null;
    const serviceName = Array.isArray(serviceEmbed)
      ? (serviceEmbed[0]?.name ?? null)
      : (serviceEmbed?.name ?? null);
    const hours =
      row.authorized_hours == null ? null : Number(row.authorized_hours);
    const endDate = (row.end_date as string | null) ?? null;
    // Skip blank authorizations (no hours and no end date) for any service.
    if (hours == null && !(endDate ?? "").trim()) continue;

    const authRow = row as unknown as ClientAuthorizationRow;
    const clientId = client.id;
    const candidate: ClientAuthWarningInput = {
      id: clientId,
      authorized_hours: hours,
      authorization_end_date: endDate,
      authorizationStartDate: (row.start_date as string).slice(0, 10),
      authorizationId: row.id as string,
      serviceName,
      displayName: client.full_name ?? null,
    };
    const existing = byClient.get(clientId);
    if (
      !existing ||
      (candidate.authorizationStartDate ?? "") > (existing.authorizationStartDate ?? "")
    ) {
      byClient.set(clientId, candidate);
    }

    if (authorizationEndedYesterdayOrEarlier(row.end_date as string | null, todayYmd)) {
      const ended = await notifyEndedAuthorizationIfNeeded(admin, {
        clientId,
        clientName: client.full_name?.trim() || "Client",
        authorization: authRow,
        serviceName,
        todayYmd,
        notify: true,
        clientVisibility: {
          archivedAt: client.archived_at,
          intakeStatus: client.intake_status,
          isDemo: client.is_demo,
        },
      });
      if (ended) endedNotified += 1;
    }
  }

  const inputs = [...byClient.values()];
  const beforeStates = new Map<string, AuthorizationWarningStateRow | null>();
  for (const c of inputs) {
    beforeStates.set(c.id, await loadWarningState(admin, c.id));
  }

  const evaluations = await syncAuthorizationWarningsForClients(admin, inputs, {
    notify: true,
    todayYmd,
  });

  let notifiedClients = endedNotified;
  for (const [clientId, evaluation] of evaluations) {
    if (!evaluation.applicable || !evaluation.fingerprint) continue;
    const before = beforeStates.get(clientId);
    const after = await loadWarningState(admin, clientId);
    if (!after) continue;
    const newlyNotified =
      !before ||
      before.auth_fingerprint !== after.auth_fingerprint ||
      after.notified_early !== Boolean(before?.notified_early) ||
      after.notified_approaching !== Boolean(before?.notified_approaching) ||
      after.notified_exceeded !== Boolean(before?.notified_exceeded) ||
      after.notified_end_date_passed !== Boolean(before?.notified_end_date_passed);
    if (
      evaluation.activeKinds.length > 0 &&
      newlyNotified &&
      (after.notified_early ||
        after.notified_approaching ||
        after.notified_exceeded ||
        after.notified_end_date_passed)
    ) {
      notifiedClients += 1;
    }
  }

  return { scanned: inputs.length, notifiedClients };
}

async function runAuthorizationWarningsScanLegacyClients(
  admin: SupabaseClient,
  opts: { todayYmd: string; limit: number }
): Promise<{ scanned: number; notifiedClients: number }> {
  type LegacyClientRow = {
    id: string;
    full_name: string | null;
    authorized_hours: number | null;
    authorization_end_date: string | null;
    current_service_id: string | null;
    archived_at?: string | null;
    intake_status?: string | null;
    is_demo?: boolean | null;
  };

  let rows: LegacyClientRow[] | null = null;
  {
    const first = await admin
      .from("clients")
      .select(
        "id, full_name, authorized_hours, authorization_end_date, current_service_id, archived_at, intake_status, is_demo"
      )
      .or("authorized_hours.not.is.null,authorization_end_date.not.is.null")
      .is("archived_at", null)
      .neq("intake_status", "discarded")
      .limit(opts.limit);

    if (first.error?.message.includes("is_demo")) {
      const fallback = await admin
        .from("clients")
        .select(
          "id, full_name, authorized_hours, authorization_end_date, current_service_id, archived_at, intake_status"
        )
        .or("authorized_hours.not.is.null,authorization_end_date.not.is.null")
        .is("archived_at", null)
        .neq("intake_status", "discarded")
        .limit(opts.limit);
      if (fallback.error) throw new Error(fallback.error.message);
      rows = (fallback.data ?? []) as LegacyClientRow[];
    } else if (first.error) {
      throw new Error(first.error.message);
    } else {
      rows = (first.data ?? []) as LegacyClientRow[];
    }
  }

  const eligibleLegacy = (rows ?? []).filter(
    (r) =>
      !clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: r.archived_at ?? null,
        intakeStatus: r.intake_status ?? null,
        isDemo: r.is_demo ?? null,
      })
  );

  const serviceIds = [
    ...new Set(
      eligibleLegacy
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

  const inputs: ClientAuthWarningInput[] = eligibleLegacy
    .map((r) => ({
      id: r.id as string,
      authorized_hours:
        r.authorized_hours == null ? null : Number(r.authorized_hours),
      authorization_end_date: (r.authorization_end_date as string | null) ?? null,
      serviceName: serviceNameById.get(r.current_service_id as string) ?? null,
      displayName: (r.full_name as string | null) ?? null,
    }))
    .filter(
      (c) => c.authorized_hours != null || (c.authorization_end_date ?? "").trim()
    );

  const evaluations = await syncAuthorizationWarningsForClients(admin, inputs, {
    notify: true,
    todayYmd: opts.todayYmd,
  });
  return { scanned: inputs.length, notifiedClients: evaluations.size };
}
