import {
  CASELOAD_ASSIGNEE_ROLES,
  caseloadAssigneeBypassesSupervisorTeamLink,
  caseloadAssigneeMutationGates,
  caseloadAssigneePickerLabel,
  caseloadAssigneeRoleLabel,
  isCaseloadAssigneeRole,
  roleMayWorkAssignedCaseload,
  type CaseloadAssigneeRole,
} from "@wayfinder/supabase/caseload-assignee";
import { isVocationalDirectorRole } from "@wayfinder/supabase/roles";
import { esIsAssignedToClient } from "@/lib/es-caseload-data";
import { isFieldSpecialistRole, isSupervisorRole } from "@wayfinder/supabase/roles";

export {
  CASELOAD_ASSIGNEE_ROLES,
  caseloadAssigneeBypassesSupervisorTeamLink,
  caseloadAssigneeMutationGates,
  caseloadAssigneePickerLabel,
  caseloadAssigneeRoleLabel,
  isCaseloadAssigneeRole,
  roleMayWorkAssignedCaseload,
  type CaseloadAssigneeRole,
};

/** Direct caseload assignment via es_client_assignments (field, supervisor, or vocational director). */
export async function staffActsAsEsForClient(
  userId: string,
  role: string | null | undefined,
  clientId: string
): Promise<boolean> {
  if (
    !isFieldSpecialistRole(role) &&
    !isSupervisorRole(role) &&
    !isVocationalDirectorRole(role)
  ) {
    return false;
  }
  return esIsAssignedToClient(userId, clientId);
}
