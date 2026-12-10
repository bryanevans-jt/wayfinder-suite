/**
 * Team Calendar visibility (server-side).
 *
 * Supervisor scope uses DIRECT REPORTS ONLY from
 * `public.supervisor_es_assignments` (supervisor_user_id → es_user_id).
 *
 * Directors use role-derived staff scope (no assignment tables):
 * - transition_director → instructor, transition_specialist, supervisor
 * - vocational_director → es, supervisor, transition_specialist
 *
 * Rules:
 * - Admin / Ops / Accounts Specialist / Super Admin: every Open schedule
 *   (any eligible role), plus the viewer's own calendar even if Closed
 * - Director: self + Open schedules in directorVisibleStaffRoles
 * - Supervisor: self + Open schedules for direct reports
 * - Everyone else: self only
 *
 * Closed schedules (enabled=false) are hidden from team views for everyone
 * except the viewer's own calendar.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { directorVisibleStaffRoles } from "@wayfinder/supabase/director-scope";
import {
  isDirectorRole,
  isSupervisorRole,
  normalizeRole,
} from "@wayfinder/supabase/roles";
import { canViewAllRendezvousCalendars } from "./schedule-permissions";
import {
  listOpenScheduleStaffUserIds,
  retainSelfOrOpenScheduleIds,
} from "./scheduling/open-schedules";

/**
 * @deprecated Prefer Open-schedule discovery. Kept for tests documenting the
 * historical ES/TS/supervisor admin filter.
 */
export const TEAM_CALENDAR_ADMIN_VISIBLE_ROLES = [
  "es",
  "transition_specialist",
  "supervisor",
] as const;

export type TeamCalendarViewer = {
  userId: string;
  role: string | null;
};

export type TeamCalendarVisibilityMode =
  | "admin_team"
  | "director_scope"
  | "supervisor_reports"
  | "self";

export type TeamCalendarVisibility = {
  mode: TeamCalendarVisibilityMode;
  /** Explicit staff user IDs allowed on the calendar. */
  staffUserIds: string[];
};

/** Pure rule helper for tests — no DB. */
export function resolveTeamCalendarVisibilityMode(
  role: string | null | undefined
): TeamCalendarVisibilityMode {
  if (canViewAllRendezvousCalendars(role)) return "admin_team";
  if (isDirectorRole(role)) return "director_scope";
  if (isSupervisorRole(role)) return "supervisor_reports";
  return "self";
}

/** @deprecated Historical ES/TS/supervisor filter — Open schedules are preferred. */
export function isTeamCalendarAdminVisibleRole(role: string | null | undefined): boolean {
  const r = normalizeRole(role);
  return (TEAM_CALENDAR_ADMIN_VISIBLE_ROLES as readonly string[]).includes(r);
}

/**
 * @deprecated Admin-tier calendars with Open schedules are now visible.
 * Returns false always so legacy callers stop stripping Ops/Admin rows.
 */
export function isTeamCalendarExcludedRole(
  role: string | null | undefined
): boolean {
  void role;
  return false;
}

/**
 * Staff user IDs a supervisor may see on Team Calendar — direct reports only
 * from `public.supervisor_es_assignments` (no office-shared TS/instructors).
 */
export async function loadSupervisorTeamCalendarStaffUserIds(
  admin: SupabaseClient,
  supervisorUserId: string
): Promise<string[]> {
  const { data, error } = await admin
    .from("supervisor_es_assignments")
    .select("es_user_id")
    .eq("supervisor_user_id", supervisorUserId);
  if (error) {
    throw new Error(`supervisor_es_assignments read failed: ${error.message}`);
  }
  return Array.from(
    new Set((data ?? []).map((row) => row.es_user_id as string).filter(Boolean))
  );
}

/**
 * Active staff matching a director's role-derived scope (instructor/TS/supervisor or ES/supervisor).
 */
export async function loadDirectorTeamCalendarStaffUserIds(
  admin: SupabaseClient,
  directorRole: string | null | undefined
): Promise<string[]> {
  const roles = [...directorVisibleStaffRoles(directorRole)];
  if (roles.length === 0) return [];
  const full = await admin
    .from("profiles")
    .select("id, role, is_active")
    .in("role", roles);
  const result =
    full.error?.message.includes("is_active")
      ? await admin.from("profiles").select("id, role").in("role", roles)
      : full;
  if (result.error) {
    throw new Error(`profiles read failed: ${result.error.message}`);
  }
  return Array.from(
    new Set(
      (result.data ?? [])
        .filter((row) => {
          const active = (row as { is_active?: boolean | null }).is_active;
          if (active === false) return false;
          return roles.includes(normalizeRole(row.role as string));
        })
        .map((row) => row.id as string)
        .filter(Boolean)
    )
  );
}

/**
 * Keep IDs whose profiles are active (`is_active !== false`).
 * Degrades to pass-through when the `is_active` column is missing.
 * Always retains `alwaysKeep` (viewer self) even if inactive.
 */
export async function retainActiveProfileStaffUserIds(
  admin: SupabaseClient,
  staffUserIds: string[],
  opts?: { alwaysKeep?: string | null }
): Promise<string[]> {
  const unique = Array.from(new Set(staffUserIds.filter(Boolean)));
  const alwaysKeep = opts?.alwaysKeep?.trim() || "";
  if (unique.length === 0) {
    return alwaysKeep ? [alwaysKeep] : [];
  }
  const full = await admin
    .from("profiles")
    .select("id, is_active")
    .in("id", unique);
  if (full.error?.message.includes("is_active")) {
    return alwaysKeep && !unique.includes(alwaysKeep)
      ? [...unique, alwaysKeep]
      : unique;
  }
  if (full.error) {
    throw new Error(`profiles read failed: ${full.error.message}`);
  }
  const active = new Set(
    (full.data ?? [])
      .filter((row) => (row as { is_active?: boolean | null }).is_active !== false)
      .map((row) => row.id as string)
      .filter(Boolean)
  );
  const retained = unique.filter((id) => active.has(id) || id === alwaysKeep);
  if (alwaysKeep && !retained.includes(alwaysKeep)) {
    retained.push(alwaysKeep);
  }
  return retained;
}

/**
 * Staff with Open (enabled, not soft-removed) schedules — any role.
 * Used for admin-tier / accountant Team Calendar browse.
 * Inactive profiles are excluded (avoids Google invalid_grant for departed team members).
 */
export async function loadAdminTeamCalendarStaffUserIds(
  admin: SupabaseClient
): Promise<string[]> {
  const openIds = await listOpenScheduleStaffUserIds(admin);
  return retainActiveProfileStaffUserIds(admin, openIds);
}

/**
 * Identity filter retained for callers; no longer strips admin-tier calendars.
 */
export async function excludeAdminTierCalendars(
  admin: SupabaseClient,
  staffUserIds: string[]
): Promise<string[]> {
  void admin;
  return Array.from(new Set(staffUserIds.filter(Boolean)));
}

/**
 * Server-side Team Calendar visibility for the signed-in viewer.
 * Always returns an explicit ID list (no unbounded "all").
 * Closed schedules are omitted except the viewer's own.
 */
export async function listTeamCalendarVisibleStaffUserIds(
  admin: SupabaseClient,
  viewer: TeamCalendarViewer
): Promise<TeamCalendarVisibility> {
  const mode = resolveTeamCalendarVisibilityMode(viewer.role);
  let candidateIds: string[];
  if (mode === "admin_team") {
    candidateIds = await loadAdminTeamCalendarStaffUserIds(admin);
  } else if (mode === "director_scope") {
    candidateIds = await loadDirectorTeamCalendarStaffUserIds(admin, viewer.role);
  } else if (mode === "supervisor_reports") {
    const scoped = await loadSupervisorTeamCalendarStaffUserIds(admin, viewer.userId);
    candidateIds = Array.from(new Set([viewer.userId, ...scoped]));
  } else {
    candidateIds = [viewer.userId];
  }

  const openScopedIds =
    mode === "self"
      ? Array.from(new Set(candidateIds.filter(Boolean)))
      : await retainSelfOrOpenScheduleIds(admin, {
          viewerUserId: viewer.userId,
          candidateIds,
        });

  // Director path already drops inactive profiles; admin/supervisor Open lists may still
  // include departed team members with leftover schedules — filter them out.
  const staffUserIds =
    mode === "self"
      ? openScopedIds
      : await retainActiveProfileStaffUserIds(admin, openScopedIds, {
          alwaysKeep: viewer.userId,
        });

  return { mode, staffUserIds };
}

/** Whether the viewer may see calendar data for a specific staff user. */
export async function canViewTeamCalendarStaff(
  admin: SupabaseClient,
  viewer: TeamCalendarViewer,
  targetStaffUserId: string
): Promise<boolean> {
  if (!targetStaffUserId) return false;
  const visibility = await listTeamCalendarVisibleStaffUserIds(admin, viewer);
  return visibility.staffUserIds.includes(targetStaffUserId);
}
