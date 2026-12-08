import { normalizeRole } from "@wayfinder/supabase/roles";

/**
 * Staff roles that may discover Rendezvous when the feature is enabled and
 * open_to_all is on (Super Admin always may when the feature flag is on).
 */
export const RENDEZVOUS_ELIGIBLE_STAFF_ROLES = [
  "es",
  "transition_specialist",
  "supervisor",
  "transition_director",
  "vocational_director",
  "admin",
  "operations_specialist",
  "accountant",
  "instructor",
  "super_admin",
] as const;

export type RendezvousEligibleStaffRole =
  (typeof RENDEZVOUS_ELIGIBLE_STAFF_ROLES)[number];

/** Pure role check for middleware discovery (no feature flags / no DB). */
export function isRendezvousEligibleStaffRole(
  role: string | null | undefined
): boolean {
  const r = normalizeRole(role);
  return (RENDEZVOUS_ELIGIBLE_STAFF_ROLES as readonly string[]).includes(r);
}
