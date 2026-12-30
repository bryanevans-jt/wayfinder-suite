/**
 * Temporary December 2026 monthly-report reassignment exception.
 *
 * Safe to delete this entire module (and its call sites / export) after the cutoff.
 * Bryan-approved one-time window so specialists reassigned late December can still
 * file December 2026 monthly reports for clients they served that month.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assigneesOverlappingInstantRange,
  type AssignmentEventRow,
} from "./es-client-assignment-events";
import { nyLocalToUtc } from "./staff-time-clock-shared";

/**
 * Temporary: Dec 2026 monthly report reassignment exception.
 * Safe to delete after the cutoff (expiresAtEastern in America/New_York).
 */
export const TEMP_DEC_2026_MONTHLY_REPORT_EXCEPTION = {
  reportMonth: "2026-12",
  /** Inclusive end of the exception window (America/New_York wall clock). */
  expiresAtEastern: "2027-01-31T23:59:59",
} as const;

/** UTC instant for expiresAtEastern (America/New_York). */
export function tempDec2026MonthlyReportExceptionExpiresAtUtc(): Date {
  return nyLocalToUtc(2027, 1, 31, 23, 59, 59);
}

/** Inclusive America/New_York bounds for December 2026. */
export function tempDec2026ReportMonthInstantBounds(): {
  startMs: number;
  endMs: number;
} {
  const startMs = nyLocalToUtc(2026, 12, 1, 0, 0, 0).getTime();
  // End of Dec 31 ET == one ms before Jan 1 00:00:00 ET.
  const endMs = nyLocalToUtc(2027, 1, 1, 0, 0, 0).getTime() - 1;
  return { startMs, endMs };
}

export function isTempDec2026MonthlyReportExceptionActive(now: Date = new Date()): boolean {
  return now.getTime() <= tempDec2026MonthlyReportExceptionExpiresAtUtc().getTime();
}

export function isTempDec2026MonthlyReportMonth(
  monthKey: string | null | undefined
): boolean {
  return (
    (monthKey ?? "").trim().slice(0, 7) ===
    TEMP_DEC_2026_MONTHLY_REPORT_EXCEPTION.reportMonth
  );
}

/** True when the user appears in assignment history overlapping December 2026 (ET). */
export function userIdWasAssignedDuringTempDec2026Month(
  events: AssignmentEventRow[],
  userId: string
): boolean {
  const uid = userId.trim();
  if (!uid) return false;
  const { startMs, endMs } = tempDec2026ReportMonthInstantBounds();
  return assigneesOverlappingInstantRange(events, startMs, endMs).includes(uid);
}

/**
 * Pure access decision for the temporary exception (does not grant current-assignee access).
 *
 * - Off after cutoff
 * - Only for report month 2026-12 (or picker calls with no month when allowWithoutReportMonth)
 * - Only when assignment history shows the user covered the client in December 2026 ET
 */
export function tempDec2026MonthlyReportExceptionAllowsAccess(opts: {
  now?: Date;
  reportMonth?: string | null;
  /** Picker / by-id lookup with no service month yet. */
  allowWithoutReportMonth?: boolean;
  userId: string;
  assignmentEventsForClient: AssignmentEventRow[];
}): boolean {
  if (!isTempDec2026MonthlyReportExceptionActive(opts.now ?? new Date())) {
    return false;
  }

  const month = (opts.reportMonth ?? "").trim().slice(0, 7);
  if (!month) {
    if (!opts.allowWithoutReportMonth) return false;
  } else if (!isTempDec2026MonthlyReportMonth(month)) {
    return false;
  }

  return userIdWasAssignedDuringTempDec2026Month(
    opts.assignmentEventsForClient,
    opts.userId
  );
}

async function loadAssignmentEventsForClientsThroughDec2026(
  admin: SupabaseClient,
  clientIds: string[]
): Promise<Map<string, AssignmentEventRow[]>> {
  const out = new Map<string, AssignmentEventRow[]>();
  if (clientIds.length === 0) return out;

  const { endMs } = tempDec2026ReportMonthInstantBounds();
  const monthEndIso = new Date(endMs).toISOString();

  const { data, error } = await admin
    .from("es_client_assignment_events")
    .select("client_id, es_user_id, effective_at")
    .in("client_id", clientIds)
    .lte("effective_at", monthEndIso)
    .order("effective_at", { ascending: true });

  if (error) {
    console.error(
      "[temp-dec-2026-monthly-report-exception] assignment events load failed:",
      error.message
    );
    return out;
  }

  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    const list = out.get(clientId) ?? [];
    list.push({
      client_id: clientId,
      es_user_id: row.es_user_id as string,
      effective_at: row.effective_at as string,
    });
    out.set(clientId, list);
  }
  return out;
}

/**
 * Clients the user was assigned to at any point during December 2026 (ET),
 * while the temporary exception window is active. Empty after cutoff.
 */
export async function loadTempDec2026ExceptionClientIdsForUser(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date()
): Promise<string[]> {
  if (!isTempDec2026MonthlyReportExceptionActive(now)) {
    return [];
  }

  const uid = userId.trim();
  if (!uid) return [];

  const { endMs } = tempDec2026ReportMonthInstantBounds();
  const monthEndIso = new Date(endMs).toISOString();

  const { data: ownRows, error: ownError } = await admin
    .from("es_client_assignment_events")
    .select("client_id")
    .eq("es_user_id", uid)
    .lte("effective_at", monthEndIso);

  if (ownError) {
    console.error(
      "[temp-dec-2026-monthly-report-exception] own events load failed:",
      ownError.message
    );
    return [];
  }

  const candidateIds = [
    ...new Set((ownRows ?? []).map((row) => row.client_id as string).filter(Boolean)),
  ];
  if (candidateIds.length === 0) return [];

  const eventsByClient = await loadAssignmentEventsForClientsThroughDec2026(
    admin,
    candidateIds
  );
  const allowed: string[] = [];
  for (const clientId of candidateIds) {
    const events = eventsByClient.get(clientId) ?? [];
    if (userIdWasAssignedDuringTempDec2026Month(events, uid)) {
      allowed.push(clientId);
    }
  }
  return allowed;
}

/** Service-role check: was this user assigned to the client during December 2026 (ET)? */
export async function userWasAssignedToClientDuringTempDec2026Month(
  admin: SupabaseClient,
  userId: string,
  clientId: string,
  now: Date = new Date()
): Promise<boolean> {
  if (!isTempDec2026MonthlyReportExceptionActive(now)) {
    return false;
  }
  const uid = userId.trim();
  const cid = clientId.trim();
  if (!uid || !cid) return false;

  const eventsByClient = await loadAssignmentEventsForClientsThroughDec2026(admin, [cid]);
  return userIdWasAssignedDuringTempDec2026Month(eventsByClient.get(cid) ?? [], uid);
}
