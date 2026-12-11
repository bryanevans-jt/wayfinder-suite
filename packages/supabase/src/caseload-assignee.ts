/**
 * Roles that may own a client caseload via es_client_assignments.
 * Shared by pickers and server checks (staff portal, hospitality, referrals).
 */
import {
  isDirectorRole,
  isFieldSpecialistRole,
  isSupervisorRole,
  isVocationalDirectorRole,
  normalizeRole,
  roleDisplayName,
} from "./roles";

export const CASELOAD_ASSIGNEE_ROLES = [
  "es",
  "transition_specialist",
  "supervisor",
  "vocational_director",
] as const;

export type CaseloadAssigneeRole = (typeof CASELOAD_ASSIGNEE_ROLES)[number];

export function isCaseloadAssigneeRole(
  role: string | null | undefined
): role is CaseloadAssigneeRole {
  const normalized = normalizeRole(role);
  return (CASELOAD_ASSIGNEE_ROLES as readonly string[]).includes(normalized);
}

/** Short picker suffix / parenthetical for assignee role. */
export function caseloadAssigneeRoleLabel(role: string | null | undefined): string {
  const r = normalizeRole(role);
  if (r === "transition_specialist") return "Transition Specialist";
  if (r === "supervisor") return "Regional Supervisor";
  if (r === "vocational_director") return roleDisplayName(r);
  if (r === "es") return "Employment Specialist";
  return roleDisplayName(r) || r;
}

/** e.g. "Victoria Beil (Director of Development & Vocational Services)" */
export function caseloadAssigneePickerLabel(
  fullName: string | null | undefined,
  role: string | null | undefined
): string {
  const name = (fullName ?? "").trim() || "Staff";
  return `${name} (${caseloadAssigneeRoleLabel(role)})`;
}

/** Vocational directors are assignable org-wide (not limited to supervisor_es links). */
export function caseloadAssigneeBypassesSupervisorTeamLink(
  role: string | null | undefined
): boolean {
  return isVocationalDirectorRole(role);
}

/**
 * Which checks run when assigning a caseload owner.
 * Assignee role is always required — admin/director org-wide scope must not skip it.
 */
export function caseloadAssigneeMutationGates(opts: {
  callerRole: string | null | undefined;
  hasSupervisorScope: boolean;
  targetRole: string | null | undefined;
}): {
  checkAssigneeRole: boolean;
  checkDirectorClientScope: boolean;
  checkSupervisorClientScope: boolean;
  checkSupervisorTeamLink: boolean;
} {
  const hasSupervisorScope = opts.hasSupervisorScope === true;
  return {
    checkAssigneeRole: true,
    checkDirectorClientScope: isDirectorRole(opts.callerRole),
    checkSupervisorClientScope: hasSupervisorScope,
    checkSupervisorTeamLink:
      hasSupervisorScope && !caseloadAssigneeBypassesSupervisorTeamLink(opts.targetRole),
  };
}

/**
 * Roles that may hit assigned-caseload write surfaces (contact logs, IJP).
 * Vocational directors are included for contact-log APIs but write org-wide
 * (see `contactLogClientAccessMode`); IJP signature stays assignment-bound.
 */
export function roleMayWorkAssignedCaseload(role: string | null | undefined): boolean {
  return (
    isFieldSpecialistRole(role) ||
    isSupervisorRole(role) ||
    isVocationalDirectorRole(role)
  );
}
