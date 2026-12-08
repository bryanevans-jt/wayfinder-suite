import {
  isAccountantRole,
  isAdminTierRole,
  isDirectorRole,
  isSuperAdminRole,
  isSupervisorRole,
} from "@wayfinder/supabase/roles";

/**
 * Whether the actor may create/update a staff schedule.
 * Super Admin: anyone. Everyone else: own schedule only.
 */
export function canEditRendezvousStaffSchedule(opts: {
  actorRole: string | null | undefined;
  actorUserId: string;
  targetStaffUserId: string;
}): boolean {
  if (!opts.actorUserId || !opts.targetStaffUserId) return false;
  if (isSuperAdminRole(opts.actorRole)) return true;
  return opts.actorUserId === opts.targetStaffUserId;
}

/** Admin / Ops / Accounts Specialist / Super Admin — view every Open schedule. */
export function canViewAllRendezvousCalendars(
  role: string | null | undefined
): boolean {
  return isAdminTierRole(role) || isAccountantRole(role);
}

/**
 * Who may see the team booking-links list (read-only).
 * Supervisors/directors: their team scope. Admin-tier + accountant: everyone Open.
 */
export function canViewTeamBookingLinks(role: string | null | undefined): boolean {
  return (
    canViewAllRendezvousCalendars(role) ||
    isSupervisorRole(role) ||
    isDirectorRole(role)
  );
}

/** Super Admin only — soft-remove a member from Rendezvous. */
export function canRemoveRendezvousSchedule(
  role: string | null | undefined
): boolean {
  return isSuperAdminRole(role);
}

/** Nav / page label for /admin — Super Admin keeps Admin Setup. */
export function rendezvousScheduleNavLabel(
  role: string | null | undefined
): string {
  return isSuperAdminRole(role) ? "Admin Setup" : "My Schedule & Booking Links";
}
