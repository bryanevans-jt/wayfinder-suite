/**
 * Client authorization history — read helpers and billed hours for a period.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  authorizationBilledHoursCountStartYmd,
  sumAuthorizationBilledHoursFromEntries,
} from "./authorization-billed-hours";
import type { ClientBillableEntry } from "./client-billable";
import { isMissingSchemaError } from "./schema-fallback";
import type { ClientAuthorizationPeriod } from "./client-authorization-lock";
import {
  authorizationPeriodCoversDate,
  normalizeAuthYmd,
  pickLatestAuthorizationByStartDate,
} from "./client-authorization-lock";
import { isArchivedClient, isPendingArchive } from "./client-archive";

/**
 * Last calendar day of the month for a `YYYY-MM` or `YYYY-MM-DD` value (UTC).
 * Avoids invalid dates like `2026-11-31` from naively appending `-31`.
 */
export function lastDayOfMonthYmd(yearMonthOrDate: string): string {
  const [y, m] = yearMonthOrDate.slice(0, 7).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0, 12, 0, 0));
  return `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, "0")}-${String(
    last.getUTCDate()
  ).padStart(2, "0")}`;
}

/**
 * Archived / discarded / demo clients must not be treated as active for auth sync,
 * end notifications, or caseload "Auth ended" badges.
 */
export function clientExcludedFromAuthorizationActiveSurfaces(opts: {
  archivedAt?: string | null;
  intakeStatus?: string | null;
  isDemo?: boolean | null;
}): boolean {
  if (opts.isDemo === true) return true;
  if ((opts.archivedAt ?? "").trim()) return true;
  if ((opts.intakeStatus ?? "").trim().toLowerCase() === "discarded") return true;
  return false;
}

/** Sync trigger / app writes may update denormalized clients.* auth fields only when eligible. */
export function shouldSyncCurrentAuthorizationToClientRow(opts: {
  archivedAt?: string | null;
  intakeStatus?: string | null;
  isDemo?: boolean | null;
}): boolean {
  return !clientExcludedFromAuthorizationActiveSurfaces(opts);
}

export type ClientAuthorizationRow = {
  id: string;
  client_id: string;
  authorization_number: string | null;
  service_id: string;
  start_date: string;
  end_date: string | null;
  authorized_hours: number | null;
  notes: string | null;
  created_at: string;
  /** Present after migration 20261209220000; null/omitted when incomplete or pre-migration. */
  completed_at?: string | null;
  completed_by?: string | null;
  completion_source?: "auto" | "manual" | null;
  services?: { name?: string | null } | { name?: string | null }[] | null;
};

export function mapAuthorizationRowsToPeriods(
  rows: ClientAuthorizationRow[]
): ClientAuthorizationPeriod[] {
  return rows.map((r) => ({
    startDate: r.start_date.slice(0, 10),
    endDate: r.end_date ? r.end_date.slice(0, 10) : null,
  }));
}

export function currentAuthorizationFromRows(
  rows: ClientAuthorizationRow[]
): ClientAuthorizationRow | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => {
    const c = b.start_date.localeCompare(a.start_date);
    if (c !== 0) return c;
    return b.created_at.localeCompare(a.created_at);
  });
  return sorted[0] ?? null;
}

/**
 * Authorization that covers a calendar day (YYYY-MM-DD).
 * When multiple periods cover the day, prefers the latest start_date (then created_at).
 */
export function authorizationForDate(
  rows: ClientAuthorizationRow[],
  ymd: string
): ClientAuthorizationRow | null {
  const day = normalizeAuthYmd(ymd);
  if (!day || rows.length === 0) return null;
  const covering = rows.filter((r) =>
    authorizationPeriodCoversDate(
      {
        startDate: r.start_date.slice(0, 10),
        endDate: r.end_date ? r.end_date.slice(0, 10) : null,
      },
      day
    )
  );
  return currentAuthorizationFromRows(covering);
}

/**
 * Authorization overlapping a service month (YYYY-MM or YYYY-MM-01).
 * Prefers the period covering the mid-month day, then any overlap by latest start.
 */
export function authorizationForServiceMonth(
  rows: ClientAuthorizationRow[],
  serviceMonth: string
): ClientAuthorizationRow | null {
  const month = (serviceMonth ?? "").trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const mid = `${month}-15`;
  const midHit = authorizationForDate(rows, mid);
  if (midHit) return midHit;
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-28`;
  const overlapping = rows.filter((r) => {
    const start = normalizeAuthYmd(r.start_date);
    if (!start) return false;
    const end = normalizeAuthYmd(r.end_date) ?? "9999-12-31";
    return start <= monthEnd && end >= monthStart;
  });
  return currentAuthorizationFromRows(overlapping);
}

/** Resolve auth # for a report date/month from history, falling back to episode then client. */
export function resolveAuthorizationNumberForReport(opts: {
  historyRows: ClientAuthorizationRow[];
  serviceDateYmd?: string | null;
  serviceMonth?: string | null;
  episodeAuthorizationNumber?: string | null;
  clientAuthorizationNumber?: string | null;
}): string {
  const fromHistory = opts.serviceDateYmd
    ? authorizationForDate(opts.historyRows, opts.serviceDateYmd)
    : opts.serviceMonth
      ? authorizationForServiceMonth(opts.historyRows, opts.serviceMonth)
      : null;
  const hist = (fromHistory?.authorization_number ?? "").trim();
  if (hist) return hist;
  const episode = (opts.episodeAuthorizationNumber ?? "").trim();
  if (episode) return episode;
  return (opts.clientAuthorizationNumber ?? "").trim();
}

export const ARCHIVED_CLIENT_ADD_AUTHORIZATION_MESSAGE =
  "This client is archived or closing. Do not renew authorization here — use Begin New Service on the Referral Queue to start a new enrollment.";

export const DIFFERENT_SERVICE_ADD_AUTHORIZATION_MESSAGE =
  "A different service requires Begin New Service (new enrollment). Renewals must keep the client's current service.";

/** Whether POST add/renew auth is allowed for this client row (active enrollments only). */
export function clientMayReceiveAuthorizationRenewal(opts: {
  archivedAt?: string | null;
  currentServiceId?: string | null;
  requestedServiceId?: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (isArchivedClient(opts.archivedAt) || isPendingArchive(opts.archivedAt)) {
    return { ok: false, error: ARCHIVED_CLIENT_ADD_AUTHORIZATION_MESSAGE };
  }
  const current = (opts.currentServiceId ?? "").trim();
  const requested = (opts.requestedServiceId ?? "").trim();
  if (current && requested && current !== requested) {
    return { ok: false, error: DIFFERENT_SERVICE_ADD_AUTHORIZATION_MESSAGE };
  }
  return { ok: true };
}

export async function loadClientAuthorizations(
  admin: SupabaseClient,
  clientId: string
): Promise<ClientAuthorizationRow[]> {
  const withCompletion =
    "id, client_id, authorization_number, service_id, start_date, end_date, authorized_hours, notes, created_at, completed_at, completed_by, completion_source, services ( name )";
  const withoutCompletion =
    "id, client_id, authorization_number, service_id, start_date, end_date, authorized_hours, notes, created_at, services ( name )";

  const first = await admin
    .from("client_authorizations")
    .select(withCompletion)
    .eq("client_id", clientId)
    .order("start_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (!first.error) {
    return (first.data ?? []) as ClientAuthorizationRow[];
  }
  if (isMissingSchemaError(first.error.message)) {
    // Pre-migration: either table missing, or completion columns not present yet.
    if (/completed_at|completed_by|completion_source/i.test(first.error.message)) {
      const second = await admin
        .from("client_authorizations")
        .select(withoutCompletion)
        .eq("client_id", clientId)
        .order("start_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (second.error) {
        if (isMissingSchemaError(second.error.message)) return [];
        throw new Error(second.error.message);
      }
      return (second.data ?? []) as ClientAuthorizationRow[];
    }
    return [];
  }
  throw new Error(first.error.message);
}

type TimeEntryRow = ClientBillableEntry & {
  service_date?: string | null;
  status?: string | null;
  service_activity_types?:
    | { code?: string | null; counts_toward_client_billable?: boolean | null }
    | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
    | null;
};

export async function loadAuthorizationBilledHoursForPeriod(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    startDate: string;
    endDate?: string | null;
  }
): Promise<{ billedHours: number; includedGvraReportAllowance: boolean }> {
  // Count window: later of auth start or 2026-12-01 (ET calendar service_date) through end.
  const start = authorizationBilledHoursCountStartYmd(opts.startDate);
  const end = (opts.endDate ?? "9999-12-31").slice(0, 10);

  const { data, error } = await admin
    .from("es_time_entries")
    .select(
      `service_date, duration_minutes, flags, client_present, delivery_mode, status,
       service_activity_types ( code, counts_toward_client_billable )`
    )
    .eq("client_id", opts.clientId)
    .gte("service_date", start)
    .lte("service_date", end)
    .neq("status", "rejected");

  if (error) {
    console.error("loadAuthorizationBilledHoursForPeriod:", error.message);
    return { billedHours: 0, includedGvraReportAllowance: false };
  }

  let includedGvraReportAllowance = false;
  for (const row of data ?? []) {
    const flags = (row.flags as Record<string, boolean> | null) ?? null;
    if (flags?.gvra_monthly_admin_allowance) {
      includedGvraReportAllowance = true;
      break;
    }
  }

  const fromEntries = sumAuthorizationBilledHoursFromEntries((data ?? []) as TimeEntryRow[]);

  if (!includedGvraReportAllowance) {
    const { data: grants, error: grantErr } = await admin
      .from("gvra_monthly_allowance_grants")
      .select("service_month")
      .eq("client_id", opts.clientId)
      .gte("service_month", `${start.slice(0, 7)}-01`)
      .lte("service_month", lastDayOfMonthYmd(end));
    if (grantErr && !isMissingSchemaError(grantErr.message)) {
      console.error("loadAuthorizationBilledHoursForPeriod grants:", grantErr.message);
    } else if ((grants ?? []).length > 0) {
      includedGvraReportAllowance = true;
    }
  }

  return { billedHours: fromEntries, includedGvraReportAllowance };
}

/**
 * In-person share of billable hours in the same authorization count window
 * (later of auth start / 2026-12-01 through end). Neutral profile note only.
 */
export async function loadAuthorizationPresentRatioForPeriod(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    startDate: string;
    endDate?: string | null;
  }
): Promise<{ ratio: number; totalMinutes: number; presentMinutes: number }> {
  const { entryCountsTowardClientBillable, entryIsActiveInPerson } = await import(
    "./client-billable"
  );
  const start = authorizationBilledHoursCountStartYmd(opts.startDate);
  const end = (opts.endDate ?? "9999-12-31").slice(0, 10);

  const { data, error } = await admin
    .from("es_time_entries")
    .select(
      `duration_minutes, client_present, delivery_mode, flags, status,
       service_activity_types ( code, counts_toward_client_billable )`
    )
    .eq("client_id", opts.clientId)
    .gte("service_date", start)
    .lte("service_date", end)
    .neq("status", "rejected");

  if (error) {
    console.error("loadAuthorizationPresentRatioForPeriod:", error.message);
    return { ratio: 0, totalMinutes: 0, presentMinutes: 0 };
  }

  let total = 0;
  let present = 0;
  for (const row of data ?? []) {
    const embed = row.service_activity_types as
      | { code?: string; counts_toward_client_billable?: boolean }
      | { code?: string; counts_toward_client_billable?: boolean }[]
      | null;
    const activity = Array.isArray(embed) ? embed[0] : embed;
    const entry = {
      duration_minutes: Number(row.duration_minutes) || 0,
      client_present: row.client_present as boolean | null,
      delivery_mode: row.delivery_mode as string | null,
      counts_toward_client_billable: activity?.counts_toward_client_billable ?? null,
      flags: (row.flags as Record<string, boolean>) ?? {},
    };
    if (!entryCountsTowardClientBillable(entry)) continue;
    total += entry.duration_minutes;
    if (entryIsActiveInPerson(entry)) {
      present += entry.duration_minutes;
    }
  }
  const ratio = total > 0 ? present / total : 0;
  return { ratio, totalMinutes: total, presentMinutes: present };
}

export function currentAuthorizationPeriod(
  rows: ClientAuthorizationRow[]
): ClientAuthorizationPeriod | null {
  const current = currentAuthorizationFromRows(rows);
  if (!current) return null;
  return {
    startDate: current.start_date.slice(0, 10),
    endDate: current.end_date ? current.end_date.slice(0, 10) : null,
  };
}

export function authorizationFingerprintForRow(row: ClientAuthorizationRow): string {
  const hours = row.authorized_hours == null ? "" : String(row.authorized_hours);
  const end = row.end_date ? row.end_date.slice(0, 10) : "";
  return `${row.id}|${hours}|${end}`;
}

export type AuthorizationEndedNotificationState = {
  authorization_id: string;
  notified_field_specialist: boolean;
  notified_accountants: boolean;
};

export async function loadAuthorizationEndedNotificationState(
  admin: SupabaseClient,
  authorizationId: string
): Promise<AuthorizationEndedNotificationState | null> {
  const { data, error } = await admin
    .from("client_authorization_ended_notifications")
    .select("authorization_id, notified_field_specialist, notified_accountants")
    .eq("authorization_id", authorizationId)
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error.message)) return null;
    console.error("loadAuthorizationEndedNotificationState:", error.message);
    return null;
  }
  if (!data) return null;
  return data as AuthorizationEndedNotificationState;
}

export type InsertClientAuthorizationInput = {
  clientId: string;
  authorizationNumber?: string | null;
  serviceId: string;
  startDate: string;
  endDate?: string | null;
  authorizedHours?: number | null;
  notes?: string | null;
  createdBy?: string | null;
};

/**
 * Idempotent: insert the first client_authorizations row from denormalized client
 * fields when history is empty. Returns existing id when a row already exists.
 * Skips when serviceId is missing. Callers that want auth-field gating should use
 * `shouldSeedAuthorizationOnActivation` first.
 */
export async function ensureInitialClientAuthorizationFromProfile(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceId: string | null | undefined;
    authorizationNumber: string | null | undefined;
    authorizationEndDate: string | null | undefined;
    authorizedHours: number | null | undefined;
    startDateYmd: string;
    createdBy?: string | null;
  }
): Promise<
  | { ok: true; id: string; created: true }
  | { ok: true; id: string; created: false }
  | { ok: true; id: null; created: false; skipped: true }
  | { error: string }
> {
  const serviceId = (opts.serviceId ?? "").trim();
  if (!serviceId) {
    return { ok: true, id: null, created: false, skipped: true };
  }

  const { data: existing, error: existingErr } = await admin
    .from("client_authorizations")
    .select("id")
    .eq("client_id", opts.clientId)
    .order("start_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingErr) {
    if (isMissingSchemaError(existingErr.message)) {
      return {
        error:
          "Client authorizations require migration 20261207140000_client_authorizations.sql.",
      };
    }
    return { error: existingErr.message };
  }
  if (existing?.id) {
    return { ok: true, id: existing.id as string, created: false };
  }

  const endYmd = normalizeAuthYmd(opts.authorizationEndDate);
  const hours =
    opts.authorizedHours == null || !Number.isFinite(Number(opts.authorizedHours))
      ? null
      : Number(opts.authorizedHours);
  const inserted = await insertClientAuthorization(admin, {
    clientId: opts.clientId,
    authorizationNumber: (opts.authorizationNumber ?? "").trim() || null,
    serviceId,
    startDate: opts.startDateYmd.slice(0, 10),
    endDate: endYmd,
    authorizedHours: hours,
    createdBy: opts.createdBy ?? null,
  });
  if ("error" in inserted) {
    return { error: inserted.error };
  }
  return { ok: true, id: inserted.id, created: true };
}

export async function insertClientAuthorization(
  admin: SupabaseClient,
  input: InsertClientAuthorizationInput
): Promise<{ ok: true; id: string } | { error: string }> {
  // Insert history only — never touch archived_at / intake_status / is_demo / list-visibility fields.
  // DB trigger sync_clients_current_authorization skips archived/discarded/demo rows.
  const { data: clientRow, error: clientErr } = await admin
    .from("clients")
    .select("id, archived_at, intake_status, is_demo, current_service_id")
    .eq("id", input.clientId)
    .maybeSingle();
  if (clientErr) {
    return { error: clientErr.message };
  }
  if (!clientRow) {
    return { error: "Client not found." };
  }

  const allowed = clientMayReceiveAuthorizationRenewal({
    archivedAt: clientRow.archived_at as string | null,
    currentServiceId: clientRow.current_service_id as string | null,
    requestedServiceId: input.serviceId,
  });
  if (!allowed.ok) {
    return { error: allowed.error };
  }

  const { data, error } = await admin
    .from("client_authorizations")
    .insert({
      client_id: input.clientId,
      authorization_number: (input.authorizationNumber ?? "").trim() || null,
      service_id: input.serviceId,
      start_date: input.startDate.slice(0, 10),
      end_date: input.endDate ? input.endDate.slice(0, 10) : null,
      authorized_hours: input.authorizedHours ?? null,
      notes: input.notes ?? null,
      created_by: input.createdBy ?? null,
    })
    .select("id")
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error.message)) {
      return {
        error:
          "Client authorizations require migration 20261207140000_client_authorizations.sql.",
      };
    }
    return { error: error.message };
  }

  // Intentionally do not update clients.archived_at / intake_status / is_demo / visibility.
  // Denormalized auth sync is DB-trigger-only and skips archived/discarded/demo clients
  // (so adding an authorization never unarchives or reactivates a client).
  return { ok: true, id: (data?.id as string) ?? "" };
}

export async function upsertAuthorizationEndedNotificationState(
  admin: SupabaseClient,
  row: AuthorizationEndedNotificationState
): Promise<void> {
  const { error } = await admin.from("client_authorization_ended_notifications").upsert(
    {
      ...row,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "authorization_id" }
  );
  if (error && !isMissingSchemaError(error.message)) {
    console.error("upsertAuthorizationEndedNotificationState:", error.message);
  }
}

export { pickLatestAuthorizationByStartDate };