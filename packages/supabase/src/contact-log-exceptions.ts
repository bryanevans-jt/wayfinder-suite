/**
 * Admin-granted per-(staff, client) exceptions to the ended-authorization contact-log lock.
 * Grants auto-expire in app logic when any authorization period covers today.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  authorizationPeriodCoversDate,
  normalizeAuthYmd,
  type ClientAuthorizationPeriod,
} from "./client-authorization-lock";
import { AUTHORIZATION_BILLED_HOURS_FLOOR_YMD } from "./authorization-billed-hours";
import { isAdminTierRole } from "./roles";
import { isMissingSchemaError } from "./schema-fallback";

export const CONTACT_LOG_EXCEPTION_GRANTED_EVENT = "contact_log_exception_granted";
export const CONTACT_LOG_EXCEPTION_REVOKED_EVENT = "contact_log_exception_revoked";

export const CONTACT_LOG_EXCEPTION_MIGRATION =
  "supabase/migrations/20261214180000_client_contact_log_exceptions.sql";

export type ContactLogExceptionRow = {
  id: string;
  client_id: string;
  staff_user_id: string;
  granted_by: string | null;
  granted_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  note: string | null;
};

export function roleMayManageContactLogExceptions(role: string | null | undefined): boolean {
  return isAdminTierRole(role);
}

/** Pure: a non-revoked grant is active only while no authorization covers today. */
export function isContactLogExceptionEffectivelyActive(opts: {
  revokedAt: string | null | undefined;
  authorizationCoversToday: boolean;
}): boolean {
  if ((opts.revokedAt ?? "").trim()) return false;
  if (opts.authorizationCoversToday) return false;
  return true;
}

export function authorizationCoversToday(
  authorizations: ClientAuthorizationPeriod[],
  todayYmd: string
): boolean {
  const today = normalizeAuthYmd(todayYmd);
  if (!today) return false;
  return authorizations.some((p) => authorizationPeriodCoversDate(p, today));
}

export type UncoveredBillableEntrySummary = {
  serviceDate: string;
  durationMinutes: number;
  entryId: string;
};

/**
 * Billable time entries whose service_date falls outside every authorization period
 * (and on/after the billed-hours floor). Pure helper for profile review.
 */
export function findBillableEntriesNotCoveredByAuthorizations(opts: {
  entries: Array<{
    id: string;
    service_date: string | null | undefined;
    duration_minutes: number;
    status?: string | null;
  }>;
  authorizations: ClientAuthorizationPeriod[];
  floorYmd?: string;
}): UncoveredBillableEntrySummary[] {
  const floor = (opts.floorYmd ?? AUTHORIZATION_BILLED_HOURS_FLOOR_YMD).slice(0, 10);
  const out: UncoveredBillableEntrySummary[] = [];
  for (const entry of opts.entries) {
    if ((entry.status ?? "").toLowerCase() === "rejected") continue;
    const day = normalizeAuthYmd(entry.service_date);
    if (!day || day < floor) continue;
    const covered = opts.authorizations.some((p) => authorizationPeriodCoversDate(p, day));
    if (covered) continue;
    out.push({
      entryId: entry.id,
      serviceDate: day,
      durationMinutes: Number(entry.duration_minutes) || 0,
    });
  }
  return out.sort((a, b) => a.serviceDate.localeCompare(b.serviceDate));
}

export async function loadActiveContactLogException(
  admin: SupabaseClient,
  opts: { clientId: string; staffUserId: string }
): Promise<ContactLogExceptionRow | null> {
  const { data, error } = await admin
    .from("client_contact_log_exceptions")
    .select("id, client_id, staff_user_id, granted_by, granted_at, revoked_at, revoked_by, note")
    .eq("client_id", opts.clientId)
    .eq("staff_user_id", opts.staffUserId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error.message)) return null;
    console.error("loadActiveContactLogException:", error.message);
    return null;
  }
  return (data as ContactLogExceptionRow | null) ?? null;
}

export async function listContactLogExceptionsForClient(
  admin: SupabaseClient,
  clientId: string
): Promise<ContactLogExceptionRow[]> {
  const { data, error } = await admin
    .from("client_contact_log_exceptions")
    .select("id, client_id, staff_user_id, granted_by, granted_at, revoked_at, revoked_by, note")
    .eq("client_id", clientId)
    .order("granted_at", { ascending: false });
  if (error) {
    if (isMissingSchemaError(error.message)) return [];
    console.error("listContactLogExceptionsForClient:", error.message);
    return [];
  }
  return (data ?? []) as ContactLogExceptionRow[];
}

export async function grantContactLogException(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    staffUserId: string;
    grantedBy: string;
    note?: string | null;
  }
): Promise<{ ok: true; id: string } | { error: string; migrationRequired?: boolean }> {
  const existing = await loadActiveContactLogException(admin, {
    clientId: opts.clientId,
    staffUserId: opts.staffUserId,
  });
  if (existing?.id) {
    return { ok: true, id: existing.id };
  }

  const { data, error } = await admin
    .from("client_contact_log_exceptions")
    .insert({
      client_id: opts.clientId,
      staff_user_id: opts.staffUserId,
      granted_by: opts.grantedBy,
      note: (opts.note ?? "").trim() || null,
    })
    .select("id")
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error.message)) {
      return {
        error: `Contact log exceptions require migration ${CONTACT_LOG_EXCEPTION_MIGRATION}.`,
        migrationRequired: true,
      };
    }
    return { error: error.message };
  }
  if (!data?.id) {
    return { error: "Could not create exception." };
  }
  return { ok: true, id: data.id as string };
}

export async function revokeContactLogException(
  admin: SupabaseClient,
  opts: { exceptionId: string; revokedBy: string }
): Promise<{ ok: true } | { error: string; migrationRequired?: boolean }> {
  const { error } = await admin
    .from("client_contact_log_exceptions")
    .update({
      revoked_at: new Date().toISOString(),
      revoked_by: opts.revokedBy,
    })
    .eq("id", opts.exceptionId)
    .is("revoked_at", null);
  if (error) {
    if (isMissingSchemaError(error.message)) {
      return {
        error: `Contact log exceptions require migration ${CONTACT_LOG_EXCEPTION_MIGRATION}.`,
        migrationRequired: true,
      };
    }
    return { error: error.message };
  }
  return { ok: true };
}

/**
 * Optionally mark an active grant revoked when authorization now covers today.
 * Safe no-op when the table is missing.
 */
export async function autoRevokeContactLogExceptionIfAuthCoversToday(
  admin: SupabaseClient,
  opts: {
    exceptionId: string;
    revokedBy?: string | null;
    authorizationCoversToday: boolean;
  }
): Promise<void> {
  if (!opts.authorizationCoversToday) return;
  await admin
    .from("client_contact_log_exceptions")
    .update({
      revoked_at: new Date().toISOString(),
      revoked_by: opts.revokedBy ?? null,
    })
    .eq("id", opts.exceptionId)
    .is("revoked_at", null);
}
