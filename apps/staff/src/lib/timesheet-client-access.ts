/**
 * Read-only client profile access from the monthly timesheet.
 *
 * Specialists (and supervisors viewing a specialist's timesheet) may open a
 * client they logged time against in a given YYYY-MM month even after reassignment.
 * Write access stays on the current assignee / normal role paths.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isAdminTierRole,
  isFieldSpecialistRole,
  isSupervisorRole,
} from "@wayfinder/supabase/roles";
import type { AppSession } from "@wayfinder/supabase/preview-server";
import { calendarMonthBoundsFromKey } from "@/lib/es-time-data";
import {
  esUserAllowedForSupervisor,
  loadSupervisorScope,
} from "@/lib/supervisor-client-scope";

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function parseTimesheetMonthKey(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  return MONTH_KEY_RE.test(value) ? value : null;
}

export function buildTimesheetClientProfileHref(opts: {
  clientId: string;
  monthKey: string;
  esUserId: string;
}): string {
  const params = new URLSearchParams({
    month: opts.monthKey,
    es: opts.esUserId,
  });
  return `/dashboard/clients/${opts.clientId}?${params.toString()}`;
}

/** True when the ES has at least one non-rejected time entry for the client in the month. */
export async function esLoggedTimeForClientInMonth(
  admin: SupabaseClient,
  opts: { esUserId: string; clientId: string; monthKey: string }
): Promise<boolean> {
  const monthKey = parseTimesheetMonthKey(opts.monthKey);
  if (!monthKey) return false;
  const esUserId = opts.esUserId.trim();
  const clientId = opts.clientId.trim();
  if (!esUserId || !clientId) return false;

  let bounds: { start: string; end: string };
  try {
    bounds = calendarMonthBoundsFromKey(monthKey);
  } catch {
    return false;
  }

  const { data, error } = await admin
    .from("es_time_entries")
    .select("id")
    .eq("es_user_id", esUserId)
    .eq("client_id", clientId)
    .gte("service_date", bounds.start)
    .lte("service_date", bounds.end)
    .neq("status", "rejected")
    .limit(1);

  if (error) {
    console.error("timesheet prior-client time lookup failed:", error.message);
    return false;
  }

  return (data?.length ?? 0) > 0;
}

export type TimesheetPriorClientAccessQuery = {
  month?: string | null;
  es?: string | null;
};

export type TimesheetPriorClientAccessResult = {
  allowed: boolean;
  monthKey: string | null;
  sourceEsUserId: string | null;
};

/**
 * Resolve read-only timesheet prior-service access for a client profile.
 * Does not grant write/casework rights.
 */
export async function resolveTimesheetPriorClientViewAccess(
  admin: SupabaseClient,
  session: AppSession,
  clientId: string,
  query: TimesheetPriorClientAccessQuery
): Promise<TimesheetPriorClientAccessResult> {
  const denied: TimesheetPriorClientAccessResult = {
    allowed: false,
    monthKey: null,
    sourceEsUserId: null,
  };

  const monthKey = parseTimesheetMonthKey(query.month);
  if (!monthKey) return denied;

  const role = session.effectiveRole;
  const viewerId = session.effectiveUserId;
  const requestedEs = (query.es ?? "").trim() || null;

  let sourceEsUserId: string | null = null;

  if (isFieldSpecialistRole(role)) {
    // Specialists may only claim their own timesheet entries.
    if (requestedEs && requestedEs !== viewerId) return denied;
    sourceEsUserId = viewerId;
  } else if (isSupervisorRole(role) && !isAdminTierRole(role)) {
    if (!requestedEs) return denied;
    const scope = await loadSupervisorScope(admin, viewerId);
    if (!esUserAllowedForSupervisor(scope, requestedEs)) return denied;
    sourceEsUserId = requestedEs;
  } else if (isAdminTierRole(role) || role === "hr" || role === "accountant") {
    // These roles already have org-wide profile view; prior-service path is unused.
    return denied;
  } else {
    return denied;
  }

  const logged = await esLoggedTimeForClientInMonth(admin, {
    esUserId: sourceEsUserId,
    clientId,
    monthKey,
  });
  if (!logged) return denied;

  return { allowed: true, monthKey, sourceEsUserId };
}
