/**
 * Director role scope — derived from staff roles, not assignment tables.
 *
 * - Transition director oversees Transition Instructors, Transition Specialists,
 *   and all Regional Supervisors (plus Pre-ETS surfaces in the app layer).
 * - Vocational director oversees Employment Specialists, Transition Specialists,
 *   and all Regional Supervisors (all vocational cases, including unassigned).
 * Supervisors report to BOTH directors by role.
 */

import {
  isDirectorRole,
  isFieldSpecialistRole,
  isReadOnlyStaffRole,
  isSupervisorRole,
  isTransitionDirectorRole,
  isVocationalDirectorRole,
  normalizeRole,
} from "./roles";

/** Staff roles a Transition Director may view/edit (calendars, caseloads, logs, KRA). */
export const TRANSITION_DIRECTOR_STAFF_ROLES = [
  "instructor",
  "transition_specialist",
  "supervisor",
] as const;

/** Staff roles a Vocational Director may view/edit (includes TS for IJP/TSE/WRT). */
export const VOCATIONAL_DIRECTOR_STAFF_ROLES = [
  "es",
  "supervisor",
  "transition_specialist",
] as const;

export type TransitionDirectorStaffRole = (typeof TRANSITION_DIRECTOR_STAFF_ROLES)[number];
export type VocationalDirectorStaffRole = (typeof VOCATIONAL_DIRECTOR_STAFF_ROLES)[number];

export function directorVisibleStaffRoles(
  directorRole: string | null | undefined
): readonly string[] {
  if (isTransitionDirectorRole(directorRole)) return TRANSITION_DIRECTOR_STAFF_ROLES;
  if (isVocationalDirectorRole(directorRole)) return VOCATIONAL_DIRECTOR_STAFF_ROLES;
  return [];
}

export function isDirectorVisibleStaffRole(
  directorRole: string | null | undefined,
  staffRole: string | null | undefined
): boolean {
  const staff = normalizeRole(staffRole);
  if (!staff) return false;
  return directorVisibleStaffRoles(directorRole).includes(staff);
}

/** Directors may mutate scoped casework (division-aware path allow-lists still apply). */
export function directorCanMutateCasework(role: string | null | undefined): boolean {
  if (isDirectorRole(role)) return true;
  if (isReadOnlyStaffRole(role)) return false;
  return true;
}

/** Admin-only areas directors must never enter (GET or mutate). */
export const DIRECTOR_BLOCKED_PATH_PREFIXES = [
  "/dashboard/super-admin",
  "/dashboard/admin",
  "/dashboard/hr",
  "/dashboard/audit",
  "/dashboard/ijp-billing",
  "/dashboard/intake-billing",
  "/dashboard/exports",
  "/dashboard/operations",
  "/dashboard/compliance",
  "/dashboard/analytics",
  "/dashboard/intake-snapshot",
  "/dashboard/referrals",
  "/dashboard/intake",
  "/dashboard/hospitality",
  "/dashboard/wrt",
  "/api/admin",
  "/api/super-admin",
  "/api/portal/users",
  "/api/portal/staff-role",
  "/api/portal/logs",
  "/api/ijp-billing",
  "/api/exports",
] as const;

/**
 * Export path exceptions: vocational directors may hit these `/api/exports/*`
 * routes for any client (enforced in each route handler via
 * `vocationalDirectorAssignedClientAccess`).
 */
export const DIRECTOR_ASSIGNED_CASELOAD_EXPORT_PATHS = [
  "/api/exports/client-activity-report",
  "/api/exports/contact-logs-daily",
  "/api/exports/vocational-service-rendered",
] as const;

/**
 * Ended Authorizations — vocational director may view + hide/unhide (page, API, PDF).
 * Renewal Mark requested/Clear stays admin-tier only at the route. Transition
 * director must not gain these paths.
 */
export const VOCATIONAL_DIRECTOR_ENDED_AUTHORIZATIONS_PATH_PREFIXES = [
  "/dashboard/ended-authorizations",
  "/api/ended-authorizations",
  "/api/exports/ended-authorizations",
] as const;

/** @deprecated Prefer DIRECTOR_ASSIGNED_CASELOAD_EXPORT_PATHS. */
export const DIRECTOR_ASSIGNED_CASELOAD_EXPORT_PATH =
  DIRECTOR_ASSIGNED_CASELOAD_EXPORT_PATHS[0];

export function isDirectorAssignedCaseloadExportPath(pathname: string): boolean {
  return DIRECTOR_ASSIGNED_CASELOAD_EXPORT_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function isVocationalDirectorEndedAuthorizationsPath(pathname: string): boolean {
  return VOCATIONAL_DIRECTOR_ENDED_AUTHORIZATIONS_PATH_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function isDirectorBlockedStaffPath(pathname: string): boolean {
  if (isDirectorAssignedCaseloadExportPath(pathname)) {
    return false;
  }
  // Unblock at the exports prefix level; role gate is in isDirectorAllowedStaffPath.
  if (isVocationalDirectorEndedAuthorizationsPath(pathname)) {
    return false;
  }
  return DIRECTOR_BLOCKED_PATH_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

/**
 * Route-level gate shared by contact-logs-daily, VPR, vocational-service-rendered,
 * client-activity-report, and `/api/es/contact-log`: active vocational directors may
 * submit/export/create notes for any client (matches Reports org-wide caseload;
 * assignment is not required).
 *
 * `assignedToClient` is accepted for call-site compatibility and ignored.
 */
export function vocationalDirectorAssignedClientAccess(opts: {
  role: string | null | undefined;
  assignedToClient?: boolean;
}): "allow" | "deny" | "not_applicable" {
  void opts.assignedToClient;
  if (!isVocationalDirectorRole(opts.role)) return "not_applicable";
  return "allow";
}

/**
 * How `/api/es/contact-log` (and related write helpers) resolve client access by role.
 * Vocational directors are org-wide; field specialists stay assignment-bound;
 * supervisors use team scope. Other roles are denied here (callers may still have
 * separate admin/portal paths).
 */
export type ContactLogClientAccessMode =
  | "vocational_director_any_client"
  | "field_assigned"
  | "supervisor_scope"
  | "deny";

export function contactLogClientAccessMode(
  role: string | null | undefined
): ContactLogClientAccessMode {
  if (isVocationalDirectorRole(role)) return "vocational_director_any_client";
  if (isFieldSpecialistRole(role)) return "field_assigned";
  if (isSupervisorRole(role)) return "supervisor_scope";
  return "deny";
}

/** Paths directors may open (GET). Anything else under /dashboard or /api is blocked. */
export const DIRECTOR_ALLOWED_PATH_PREFIXES = [
  "/dashboard/director",
  "/dashboard/clients",
  "/dashboard/billable-hours",
  "/dashboard/messages",
  "/dashboard/pre-ets",
  "/dashboard/team",
  "/dashboard/core-four",
  "/dashboard/share-moments",
  "/dashboard/help",
  "/dashboard/feedback",
  "/dashboard/profile",
  "/dashboard/pto",
  "/dashboard/rendezvous",
  "/dashboard/reporting",
  "/api/pre-ets",
  "/api/pre-ets-access",
  "/api/staff-pto",
  "/api/feedback",
  "/api/profile",
  "/api/team-directory",
  "/api/team-moments",
  "/api/notifications",
  "/api/messages",
  "/api/es",
  "/api/clients",
  "/api/billable-hours",
  "/api/hospitality/client-es",
  "/api/portal/assignments",
  "/api/exports/client-activity-report",
  "/api/exports/contact-logs-daily",
  "/api/exports/vocational-service-rendered",
  "/api/report-alerts",
  "/api/auth",
  "/api/preview",
  "/api/health",
] as const;

/**
 * Division-aware mutating paths. Middleware allows non-GET only when the path
 * matches this list (plus auth/session). Accounts-only Pre-ETS and admin APIs
 * stay blocked via DIRECTOR_BLOCKED + role gates inside those routes.
 */
export const VOCATIONAL_DIRECTOR_MUTATION_PATH_PREFIXES = [
  "/api/clients",
  "/api/es",
  "/api/messages",
  "/api/billable-hours",
  "/api/hospitality/client-es",
  "/api/portal/assignments",
  "/api/profile",
  "/api/staff-pto",
  "/api/feedback",
  "/api/notifications",
  "/api/team-moments",
  "/api/team-directory",
  "/api/ended-authorizations",
] as const;

export const TRANSITION_DIRECTOR_MUTATION_PATH_PREFIXES = [
  "/api/clients",
  "/api/es",
  "/api/messages",
  "/api/billable-hours",
  "/api/hospitality/client-es",
  "/api/portal/assignments",
  "/api/pre-ets",
  "/api/pre-ets-access",
  "/api/profile",
  "/api/staff-pto",
  "/api/feedback",
  "/api/notifications",
  "/api/team-moments",
  "/api/team-directory",
] as const;

export function directorMutationPathPrefixes(
  role: string | null | undefined
): readonly string[] {
  if (isVocationalDirectorRole(role)) return VOCATIONAL_DIRECTOR_MUTATION_PATH_PREFIXES;
  if (isTransitionDirectorRole(role)) return TRANSITION_DIRECTOR_MUTATION_PATH_PREFIXES;
  return [];
}

export function isDirectorMutationAllowedPath(
  pathname: string,
  role: string | null | undefined
): boolean {
  if (!isDirectorRole(role)) return true;
  if (isDirectorBlockedStaffPath(pathname)) return false;
  if (
    isVocationalDirectorRole(role) &&
    (pathname.startsWith("/dashboard/pre-ets") || pathname.startsWith("/api/pre-ets"))
  ) {
    return false;
  }
  return directorMutationPathPrefixes(role).some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function isDirectorAllowedStaffPath(
  pathname: string,
  role: string | null | undefined
): boolean {
  if (!isDirectorRole(role)) return true;
  if (pathname === "/dashboard" || pathname === "/") return true;
  if (pathname.startsWith("/walkthrough") || pathname.startsWith("/login") || pathname.startsWith("/auth")) {
    return true;
  }
  if (isDirectorBlockedStaffPath(pathname)) return false;
  // Ended Authorizations: vocational director read-only only (not transition director).
  if (isVocationalDirectorEndedAuthorizationsPath(pathname)) {
    return isVocationalDirectorRole(role);
  }
  // Vocational directors do not get Pre-ETS.
  if (
    isVocationalDirectorRole(role) &&
    (pathname.startsWith("/dashboard/pre-ets") || pathname.startsWith("/api/pre-ets"))
  ) {
    return false;
  }
  const underStaffApp =
    pathname.startsWith("/dashboard") || pathname.startsWith("/api/");
  if (!underStaffApp) return true;
  return DIRECTOR_ALLOWED_PATH_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

/** Safe HTTP methods for read-only directors (mutations blocked server-side). */
export function isReadOnlySafeHttpMethod(method: string): boolean {
  const m = method.toUpperCase();
  return m === "GET" || m === "HEAD" || m === "OPTIONS";
}

export function readOnlyMutationAllowedPath(pathname: string): boolean {
  // Auth / session lifecycle only.
  return (
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/api/preview/stop") ||
    pathname.startsWith("/api/preview/handoff") ||
    pathname === "/api/health"
  );
}

/**
 * Same discarded / demo flags the app uses elsewhere
 * (`clientExcludedFromAuthorizationActiveSurfaces`, authorization surfaces).
 * Archived is intentionally NOT excluded for vocational directors.
 */
export function isDiscardedClientIntakeStatus(
  intakeStatus: string | null | undefined
): boolean {
  return (intakeStatus ?? "").trim().toLowerCase() === "discarded";
}

export function isDemoClientFlag(isDemo: boolean | null | undefined): boolean {
  return isDemo === true;
}

/**
 * Vocational director may see / edit a client unless it is discarded or demo.
 * Archived clients remain visible.
 */
export function vocationalDirectorMaySeeClient(opts: {
  intakeStatus?: string | null;
  isDemo?: boolean | null;
}): boolean {
  if (isDemoClientFlag(opts.isDemo)) return false;
  if (isDiscardedClientIntakeStatus(opts.intakeStatus)) return false;
  return true;
}

/**
 * Whether a director may edit this client's casework (app-layer; works without SQL migration).
 * Vocational: all non-discarded, non-demo clients. Transition: assignee/supervisor in scope.
 */
export function directorMayEditClientCasework(opts: {
  directorRole: string | null | undefined;
  assigneeRoles: Array<string | null | undefined>;
  supervisorRole?: string | null | undefined;
  intakeStatus?: string | null;
  isDemo?: boolean | null;
}): boolean {
  if (isVocationalDirectorRole(opts.directorRole)) {
    return vocationalDirectorMaySeeClient({
      intakeStatus: opts.intakeStatus,
      isDemo: opts.isDemo,
    });
  }
  if (!isTransitionDirectorRole(opts.directorRole)) return false;
  if (opts.assigneeRoles.some((r) => isDirectorVisibleStaffRole(opts.directorRole, r))) {
    return true;
  }
  return isDirectorVisibleStaffRole(opts.directorRole, opts.supervisorRole);
}
