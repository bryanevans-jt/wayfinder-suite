/**
 * Service-complete for client_authorizations — pure helpers + selection rules.
 * Catch-up contact logs inside the authorization period remain allowed when complete.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  clientExcludedFromAuthorizationActiveSurfaces,
  type ClientAuthorizationRow,
} from "./client-authorizations";
import { normalizeAuthYmd } from "./client-authorization-lock";
import {
  isAccountantRole,
  isAdminTierRole,
  isOperationsSpecialistRole,
  isSuperAdminRole,
} from "./roles";
import { isMissingSchemaError } from "./schema-fallback";
import { addCalendarDaysYmd } from "./authorization-completion-dates";

/** Days after end_date before an ended auth with no successor is auto-marked complete. */
export const AUTHORIZATION_AUTO_COMPLETE_GRACE_DAYS = 14;

export type AuthorizationCompletionSource = "auto" | "manual";

export type ClientAuthorizationCompletionFields = {
  completed_at: string | null;
  completed_by: string | null;
  completion_source: AuthorizationCompletionSource | null;
};

export type ClientAuthorizationRowWithCompletion = ClientAuthorizationRow &
  Partial<ClientAuthorizationCompletionFields>;

export function canManageAuthorizationCompletion(role: string | null | undefined): boolean {
  return isAdminTierRole(role) || isAccountantRole(role);
}

/**
 * Who may UPDATE client_authorizations.end_date (typo fixes only).
 * Mirrors SQL trigger prevent_client_authorization_end_date_mutation + auth_user_is_admin_tier():
 * admin tier only — Accounts and all other roles must add a new history row.
 */
export function roleMayCorrectAuthorizationEndDate(role: string | null | undefined): boolean {
  return isAdminTierRole(role);
}

/**
 * Who may UPDATE client_authorizations.authorization_number in place (typo / catch-up fixes).
 * Super Admin or Operations Specialist — does not create a new period or change dates/units/status.
 */
export function roleMayCorrectAuthorizationNumber(role: string | null | undefined): boolean {
  return isSuperAdminRole(role) || isOperationsSpecialistRole(role);
}

/**
 * Who may UPDATE client_authorizations.authorized_hours in place (edit or clear).
 * Super Admin only — Operations Specialist, Admin, and Accounts Specialist cannot.
 */
export function roleMayCorrectAuthorizedHours(role: string | null | undefined): boolean {
  return isSuperAdminRole(role);
}

/**
 * Who may create a client's first authorization history row when none exists
 * (catch-up / missing auth #). Super Admin only — other roles keep existing renew flows.
 */
export function roleMayBootstrapClientAuthorization(role: string | null | undefined): boolean {
  return isSuperAdminRole(role);
}

/**
 * Payload for an in-place authorized-hours correction.
 * Intentionally only includes authorized_hours so callers cannot widen the update.
 * Empty clears to null; 0 is a real value meaning zero hours.
 */
export function authorizedHoursCorrectionUpdate(authorizedHours: number | null): {
  authorized_hours: number | null;
} {
  return { authorized_hours: authorizedHours };
}

/** Intake audit event when Super Admin creates a missing authorization period. */
export const AUTHORIZATION_CREATED_BY_SUPER_ADMIN_EVENT = "authorization_created_by_super_admin";

/** Validate corrected end_date >= start_date (YYYY-MM-DD). */
export function validateAuthorizationEndDateCorrection(opts: {
  startDate: string | null | undefined;
  endDate: string | null | undefined;
}): { ok: true; endDate: string } | { ok: false; error: string } {
  const start = normalizeAuthYmd(opts.startDate);
  const end = normalizeAuthYmd(opts.endDate);
  if (!end) {
    return { ok: false, error: "Authorization end date is required." };
  }
  if (!start) {
    return { ok: false, error: "Authorization start date is missing." };
  }
  if (end < start) {
    return { ok: false, error: "End date must be on or after the start date." };
  }
  return { ok: true, endDate: end };
}

/**
 * Synthetic list id when the client only has denormalized profile auth fields
 * (no client_authorizations row yet). Saving Edit end date / authorization number /
 * authorized hours creates the first history row from the profile.
 */
export const PROFILE_AUTHORIZATION_SENTINEL_ID = "profile";

export function isProfileAuthorizationSentinel(id: string | null | undefined): boolean {
  return (id ?? "").trim() === PROFILE_AUTHORIZATION_SENTINEL_ID;
}

/**
 * Which correction controls the Authorization history panel may offer for a row.
 * Number and hours edits are available on the profile placeholder sentinel; completion is not.
 */
export function authorizationHistoryCorrectionButtonsVisible(opts: {
  canCorrectAuthorizationNumber: boolean;
  canCorrectAuthorizedHours: boolean;
  canCorrectEndDate: boolean;
  isProfileSentinel: boolean;
}): {
  editAuthorizationNumber: boolean;
  editAuthorizedHours: boolean;
  editEndDate: boolean;
  manageCompletion: boolean;
} {
  return {
    editAuthorizationNumber: opts.canCorrectAuthorizationNumber,
    editAuthorizedHours: opts.canCorrectAuthorizedHours,
    editEndDate: opts.canCorrectEndDate,
    manageCompletion: !opts.isProfileSentinel,
  };
}

/**
 * Values to seed the first history row from the profile placeholder, with an optional
 * in-place correction applied before insert (same pattern as Edit end date).
 */
export function resolveProfileAuthorizationSeedFields(opts: {
  profileAuthorizationNumber: string | null | undefined;
  profileAuthorizedHours: number | null | undefined;
  profileAuthorizationEndDate: string | null | undefined;
  authorizationNumberCorrection?: string;
  authorizedHoursCorrection?: number | null;
  endDateCorrection?: string;
}): {
  authorizationNumber: string | null;
  authorizedHours: number | null;
  authorizationEndDate: string | null;
  previousNumber: string | null;
  previousHours: number | null;
  previousEndDate: string | null;
} {
  const previousNumber = (opts.profileAuthorizationNumber ?? "").trim() || null;
  const previousHours =
    opts.profileAuthorizedHours == null ||
    !Number.isFinite(Number(opts.profileAuthorizedHours))
      ? null
      : Number(opts.profileAuthorizedHours);
  const previousEndDate = normalizeAuthYmd(opts.profileAuthorizationEndDate);

  const authorizationNumber =
    opts.authorizationNumberCorrection !== undefined
      ? opts.authorizationNumberCorrection.trim() || null
      : previousNumber;
  const authorizedHours =
    opts.authorizedHoursCorrection !== undefined
      ? opts.authorizedHoursCorrection
      : previousHours;
  const authorizationEndDate =
    opts.endDateCorrection !== undefined
      ? normalizeAuthYmd(opts.endDateCorrection)
      : previousEndDate;

  return {
    authorizationNumber,
    authorizedHours,
    authorizationEndDate,
    previousNumber,
    previousHours,
    previousEndDate,
  };
}

/**
 * Clients have no authorization_start_date column. Prefer created_at / referred_at
 * (already converted to YYYY-MM-DD by the caller), then today, then the end date
 * so end>=start validation can still succeed.
 */
export function resolveProfileAuthorizationStartDateYmd(opts: {
  createdAtYmd: string | null | undefined;
  referredAtYmd?: string | null | undefined;
  endDateYmd: string | null | undefined;
  todayYmd: string;
}): string {
  const created = normalizeAuthYmd(opts.createdAtYmd);
  if (created) return created;
  const referred = normalizeAuthYmd(opts.referredAtYmd);
  if (referred) return referred;
  const today = normalizeAuthYmd(opts.todayYmd);
  if (today) return today;
  return normalizeAuthYmd(opts.endDateYmd) ?? opts.todayYmd.slice(0, 10);
}

export type ProfileAuthorizationDisplayItem = {
  id: typeof PROFILE_AUTHORIZATION_SENTINEL_ID;
  authorizationNumber: string | null;
  serviceName: string | null;
  startDate: string;
  endDate: string;
  authorizedHours: number | null;
  notes: string | null;
  completedAt: null;
  completionSource: null;
};

/** Build a panel row from profile fields when history is empty but an end date exists. */
export function buildProfileAuthorizationDisplayItem(opts: {
  authorizationNumber: string | null | undefined;
  serviceName: string | null | undefined;
  authorizedHours: number | null | undefined;
  endDate: string | null | undefined;
  createdAtYmd: string | null | undefined;
  referredAtYmd?: string | null | undefined;
  todayYmd: string;
}): ProfileAuthorizationDisplayItem | null {
  const endDate = normalizeAuthYmd(opts.endDate);
  if (!endDate) return null;
  const startDate = resolveProfileAuthorizationStartDateYmd({
    createdAtYmd: opts.createdAtYmd,
    referredAtYmd: opts.referredAtYmd,
    endDateYmd: endDate,
    todayYmd: opts.todayYmd,
  });
  const hours =
    opts.authorizedHours == null || !Number.isFinite(Number(opts.authorizedHours))
      ? null
      : Number(opts.authorizedHours);
  return {
    id: PROFILE_AUTHORIZATION_SENTINEL_ID,
    authorizationNumber: (opts.authorizationNumber ?? "").trim() || null,
    serviceName: (opts.serviceName ?? "").trim() || null,
    startDate,
    endDate,
    authorizedHours: hours,
    notes: "From client profile (no authorization history row yet).",
    completedAt: null,
    completionSource: null,
  };
}

/**
 * Whether activation should seed the first history row from referral/profile fields.
 * Requires a service; skips when there is nothing auth-related to persist.
 */
export function shouldSeedAuthorizationOnActivation(opts: {
  serviceId: string | null | undefined;
  authorizationNumber: string | null | undefined;
  authorizationEndDate: string | null | undefined;
  authorizedHours: number | null | undefined;
}): boolean {
  if (!(opts.serviceId ?? "").trim()) return false;
  if ((opts.authorizationNumber ?? "").trim()) return true;
  if (normalizeAuthYmd(opts.authorizationEndDate)) return true;
  return opts.authorizedHours != null && Number.isFinite(Number(opts.authorizedHours));
}

/** Trim and require a non-empty authorization number for in-place correction. */
export function validateAuthorizationNumberCorrection(opts: {
  authorizationNumber: string | null | undefined;
}): { ok: true; authorizationNumber: string } | { ok: false; error: string } {
  const next = (opts.authorizationNumber ?? "").trim();
  if (!next) {
    return { ok: false, error: "Authorization number is required." };
  }
  return { ok: true, authorizationNumber: next };
}

/**
 * Payload for an in-place authorization-number correction.
 * Intentionally only includes authorization_number so callers cannot widen the update.
 */
export function authorizationNumberCorrectionUpdate(authorizationNumber: string): {
  authorization_number: string;
} {
  return { authorization_number: authorizationNumber };
}

/**
 * Soft warning when the trimmed number already appears on a different authorization row.
 * Does not block the save — Super Admin may still correct catch-up duplicates intentionally.
 */
export function duplicateAuthorizationNumberWarning(opts: {
  authorizationId: string;
  authorizationNumber: string;
  others: Array<{ id: string; authorization_number: string | null }>;
}): string | null {
  const needle = opts.authorizationNumber.trim().toLowerCase();
  if (!needle) return null;
  const hit = opts.others.find(
    (row) =>
      row.id !== opts.authorizationId &&
      (row.authorization_number ?? "").trim().toLowerCase() === needle
  );
  if (!hit) return null;
  return "This authorization number is already used on another authorization.";
}

/**
 * After an admin typo-fix on end_date: clear auto completion when the row would
 * no longer be eligible for auto-complete (e.g. end moved into the future or inside grace).
 * Manual completions are left alone.
 */
export function shouldClearAutoCompletionAfterEndDateCorrection(opts: {
  completionSource: string | null | undefined;
  completedAt: string | null | undefined;
  newEndDate: string | null | undefined;
  todayYmd: string;
  hasLaterOrFutureAuthorization: boolean;
  graceDays?: number;
}): boolean {
  if (!authorizationIsComplete({ completed_at: opts.completedAt ?? null })) return false;
  if ((opts.completionSource ?? "").trim().toLowerCase() !== "auto") return false;
  const stillEligible = authorizationEligibleForAutoComplete({
    endDate: opts.newEndDate,
    completedAt: null,
    todayYmd: opts.todayYmd,
    hasLaterOrFutureAuthorization: opts.hasLaterOrFutureAuthorization,
    graceDays: opts.graceDays,
  });
  return !stillEligible;
}

export function authorizationIsComplete(
  row: { completed_at?: string | null } | null | undefined
): boolean {
  return Boolean((row?.completed_at ?? "").trim());
}

/**
 * Whether this ended authorization is ready for auto-complete on todayYmd.
 * Requires end_date + grace days elapsed, not already complete, and no later/future auth.
 */
export function authorizationEligibleForAutoComplete(opts: {
  endDate: string | null | undefined;
  completedAt: string | null | undefined;
  todayYmd: string;
  /** True when another auth for the same client has a later start_date or starts on/after today. */
  hasLaterOrFutureAuthorization: boolean;
  graceDays?: number;
}): boolean {
  if (authorizationIsComplete({ completed_at: opts.completedAt ?? null })) return false;
  if (opts.hasLaterOrFutureAuthorization) return false;
  const end = normalizeAuthYmd(opts.endDate);
  const today = normalizeAuthYmd(opts.todayYmd);
  if (!end || !today) return false;
  if (end >= today) return false;
  const grace = opts.graceDays ?? AUTHORIZATION_AUTO_COMPLETE_GRACE_DAYS;
  const eligibleOn = addCalendarDaysYmd(end, grace);
  if (!eligibleOn) return false;
  return today >= eligibleOn;
}

/** Later start_date than candidate, or any period that starts on/after today. */
export function clientHasLaterOrFutureAuthorization(opts: {
  candidate: Pick<ClientAuthorizationRow, "id" | "start_date">;
  all: Array<Pick<ClientAuthorizationRow, "id" | "start_date">>;
  todayYmd: string;
}): boolean {
  const today = normalizeAuthYmd(opts.todayYmd) ?? "";
  const candidateStart = normalizeAuthYmd(opts.candidate.start_date) ?? "";
  for (const row of opts.all) {
    if (row.id === opts.candidate.id) continue;
    const start = normalizeAuthYmd(row.start_date) ?? "";
    if (!start) continue;
    if (start > candidateStart) return true;
    if (today && start >= today) return true;
  }
  return false;
}

export function selectAuthorizationsForAutoComplete(opts: {
  rows: ClientAuthorizationRowWithCompletion[];
  todayYmd: string;
  graceDays?: number;
}): ClientAuthorizationRowWithCompletion[] {
  const { rows, todayYmd } = opts;
  const graceDays = opts.graceDays ?? AUTHORIZATION_AUTO_COMPLETE_GRACE_DAYS;
  return rows.filter((row) =>
    authorizationEligibleForAutoComplete({
      endDate: row.end_date,
      completedAt: row.completed_at ?? null,
      todayYmd,
      hasLaterOrFutureAuthorization: clientHasLaterOrFutureAuthorization({
        candidate: row,
        all: rows,
        todayYmd,
      }),
      graceDays,
    })
  );
}

/** Caseload / profile badge when the current authorization is complete. */
export function serviceCompleteBadgeLabel(complete: boolean): string | null {
  return complete ? "Service complete" : null;
}

/**
 * Referral / intake may set authorization number/hours/end only while the client is
 * still in referral intake (`new_referral` / `pending_authorization`) and has no
 * authorization history rows. Existing / activated clients must add a new history row
 * instead of rewriting clients.authorization_* via referral PATCH.
 */
export function referralMaySetClientAuthorizationFields(opts: {
  intakeStatus: string | null | undefined;
  hasAuthorizationHistory: boolean;
}): boolean {
  if (opts.hasAuthorizationHistory) return false;
  const status = (opts.intakeStatus ?? "").trim().toLowerCase();
  return status === "new_referral" || status === "pending_authorization";
}

export function isAuthorizationCompletionSchemaError(message: string): boolean {
  return (
    isMissingSchemaError(message) ||
    /completed_at|completed_by|completion_source/i.test(message)
  );
}

export async function markClientAuthorizationComplete(
  admin: SupabaseClient,
  opts: {
    authorizationId: string;
    actorUserId: string | null;
    source: AuthorizationCompletionSource;
    completedAtIso?: string;
  }
): Promise<{ ok: true } | { error: string; migrationRequired?: boolean }> {
  const payload = {
    completed_at: opts.completedAtIso ?? new Date().toISOString(),
    completed_by: opts.source === "manual" ? opts.actorUserId : null,
    completion_source: opts.source,
  };
  const { error } = await admin
    .from("client_authorizations")
    .update(payload)
    .eq("id", opts.authorizationId)
    .is("completed_at", null);
  if (error) {
    if (isAuthorizationCompletionSchemaError(error.message)) {
      return {
        error:
          "Authorization completion requires migration 20261209220000_client_authorization_completion.sql.",
        migrationRequired: true,
      };
    }
    return { error: error.message };
  }
  return { ok: true };
}

export async function undoClientAuthorizationComplete(
  admin: SupabaseClient,
  opts: { authorizationId: string; actorUserId: string }
): Promise<{ ok: true } | { error: string; migrationRequired?: boolean }> {
  // Clear completion; keep completed_by as the undo actor for audit (source/timestamp cleared).
  const { error } = await admin
    .from("client_authorizations")
    .update({
      completed_at: null,
      completed_by: opts.actorUserId,
      completion_source: null,
    })
    .eq("id", opts.authorizationId)
    .not("completed_at", "is", null);
  if (error) {
    if (isAuthorizationCompletionSchemaError(error.message)) {
      return {
        error:
          "Authorization completion requires migration 20261209220000_client_authorization_completion.sql.",
        migrationRequired: true,
      };
    }
    return { error: error.message };
  }
  return { ok: true };
}

/** Current (latest start_date) authorization completion by client id. Migration-safe. */
export async function loadCurrentAuthorizationCompletionByClient(
  admin: SupabaseClient,
  clientIds: string[]
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const ids = [...new Set(clientIds.filter(Boolean))];
  for (const id of ids) out.set(id, false);
  if (ids.length === 0) return out;

  const { data, error } = await admin
    .from("client_authorizations")
    .select("id, client_id, start_date, created_at, completed_at")
    .in("client_id", ids)
    .order("start_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    if (isAuthorizationCompletionSchemaError(error.message)) return out;
    console.error("loadCurrentAuthorizationCompletionByClient:", error.message);
    return out;
  }

  const seen = new Set<string>();
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    if (seen.has(clientId)) continue;
    seen.add(clientId);
    out.set(clientId, Boolean((row.completed_at as string | null)?.trim()));
  }
  return out;
}

export type AutoCompleteRunResult = {
  scanned: number;
  marked: number;
  legacySeeded: number;
  skippedMissingSchema: boolean;
  errors: string[];
};

/**
 * Daily job: mark ended authorizations complete after the grace period when no successor exists.
 * Also seeds a history row for clients that only have clients.authorization_end_date.
 */
export async function runAuthorizationAutoComplete(
  admin: SupabaseClient,
  opts: { todayYmd: string; graceDays?: number }
): Promise<AutoCompleteRunResult> {
  const result: AutoCompleteRunResult = {
    scanned: 0,
    marked: 0,
    legacySeeded: 0,
    skippedMissingSchema: false,
    errors: [],
  };
  const graceDays = opts.graceDays ?? AUTHORIZATION_AUTO_COMPLETE_GRACE_DAYS;
  const today = opts.todayYmd;

  const { data: authRows, error: authErr } = await admin
    .from("client_authorizations")
    .select(
      "id, client_id, authorization_number, service_id, start_date, end_date, authorized_hours, notes, created_at, completed_at, completed_by, completion_source"
    )
    .is("completed_at", null)
    .not("end_date", "is", null);

  if (authErr) {
    if (isAuthorizationCompletionSchemaError(authErr.message)) {
      result.skippedMissingSchema = true;
      return result;
    }
    result.errors.push(authErr.message);
    return result;
  }

  const byClient = new Map<string, ClientAuthorizationRowWithCompletion[]>();
  for (const row of (authRows ?? []) as ClientAuthorizationRowWithCompletion[]) {
    const list = byClient.get(row.client_id) ?? [];
    list.push(row);
    byClient.set(row.client_id, list);
  }

  // Load all rows per client (including already-complete) for successor checks.
  const clientIds = [...byClient.keys()];
  const allByClient = new Map<string, ClientAuthorizationRowWithCompletion[]>();
  if (clientIds.length > 0) {
    const { data: allRows, error: allErr } = await admin
      .from("client_authorizations")
      .select(
        "id, client_id, authorization_number, service_id, start_date, end_date, authorized_hours, notes, created_at, completed_at, completed_by, completion_source"
      )
      .in("client_id", clientIds);
    if (allErr) {
      if (isAuthorizationCompletionSchemaError(allErr.message)) {
        result.skippedMissingSchema = true;
        return result;
      }
      result.errors.push(allErr.message);
      return result;
    }
    for (const row of (allRows ?? []) as ClientAuthorizationRowWithCompletion[]) {
      const list = allByClient.get(row.client_id) ?? [];
      list.push(row);
      allByClient.set(row.client_id, list);
    }
  }

  const { data: clientMeta } = clientIds.length
    ? await admin
        .from("clients")
        .select("id, archived_at, intake_status, is_demo")
        .in("id", clientIds)
    : { data: [] as { id: string; archived_at: string | null; intake_status: string | null; is_demo: boolean | null }[] };

  const excluded = new Set(
    (clientMeta ?? [])
      .filter((c) =>
        clientExcludedFromAuthorizationActiveSurfaces({
          archivedAt: c.archived_at,
          intakeStatus: c.intake_status,
          isDemo: c.is_demo,
        })
      )
      .map((c) => c.id as string)
  );

  for (const [clientId, incomplete] of byClient) {
    if (excluded.has(clientId)) continue;
    const all = allByClient.get(clientId) ?? incomplete;
    result.scanned += incomplete.length;
    const eligible = selectAuthorizationsForAutoComplete({
      rows: all,
      todayYmd: today,
      graceDays,
    }).filter((r) => incomplete.some((i) => i.id === r.id));

    for (const row of eligible) {
      const marked = await markClientAuthorizationComplete(admin, {
        authorizationId: row.id,
        actorUserId: null,
        source: "auto",
      });
      if ("error" in marked) {
        if (marked.migrationRequired) {
          result.skippedMissingSchema = true;
          return result;
        }
        result.errors.push(`${row.id}: ${marked.error}`);
      } else {
        result.marked += 1;
      }
    }
  }

  // Legacy: clients with denormalized end date only (no history rows).
  const { data: legacyClients, error: legacyErr } = await admin
    .from("clients")
    .select(
      "id, authorization_number, authorized_hours, authorization_end_date, current_service_id, created_at, archived_at, intake_status, is_demo"
    )
    .not("authorization_end_date", "is", null)
    .not("current_service_id", "is", null);

  if (legacyErr) {
    result.errors.push(legacyErr.message);
    return result;
  }

  for (const client of legacyClients ?? []) {
    if (
      clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: client.archived_at as string | null,
        intakeStatus: client.intake_status as string | null,
        isDemo: client.is_demo as boolean | null,
      })
    ) {
      continue;
    }
    const clientId = client.id as string;
    const { count, error: countErr } = await admin
      .from("client_authorizations")
      .select("id", { count: "exact", head: true })
      .eq("client_id", clientId);
    if (countErr) {
      if (isAuthorizationCompletionSchemaError(countErr.message)) {
        result.skippedMissingSchema = true;
        return result;
      }
      result.errors.push(countErr.message);
      continue;
    }
    if ((count ?? 0) > 0) continue;

    const endDate = normalizeAuthYmd(client.authorization_end_date as string);
    if (
      !authorizationEligibleForAutoComplete({
        endDate,
        completedAt: null,
        todayYmd: today,
        hasLaterOrFutureAuthorization: false,
        graceDays,
      })
    ) {
      continue;
    }

    const startDate =
      normalizeAuthYmd(
        client.created_at
          ? String(client.created_at).slice(0, 10)
          : endDate
      ) ?? endDate!;

    const { data: inserted, error: insertErr } = await admin
      .from("client_authorizations")
      .insert({
        client_id: clientId,
        authorization_number: (client.authorization_number as string | null) ?? null,
        service_id: client.current_service_id as string,
        start_date: startDate,
        end_date: endDate,
        authorized_hours: client.authorized_hours as number | null,
        notes: "Seeded for auto service-complete (legacy clients.authorization_end_date only)",
        completed_at: new Date().toISOString(),
        completed_by: null,
        completion_source: "auto",
      })
      .select("id")
      .maybeSingle();

    if (insertErr) {
      if (isAuthorizationCompletionSchemaError(insertErr.message)) {
        result.skippedMissingSchema = true;
        return result;
      }
      result.errors.push(`${clientId}: ${insertErr.message}`);
      continue;
    }
    if (inserted?.id) {
      result.legacySeeded += 1;
      result.marked += 1;
    }
  }

  return result;
}
