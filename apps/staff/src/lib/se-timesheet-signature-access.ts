import type { SupabaseClient } from "@supabase/supabase-js";
import { isTraditionalSupportedEmploymentService } from "@wayfinder/branding";
import {
  isAccountantRole,
  isAdminTierRole,
  isFieldSpecialistRole,
  isSupervisorRole,
  isVocationalDirectorRole,
} from "@wayfinder/supabase/roles";
import { esIsAssignedToClient } from "@/lib/es-caseload-data";
import { clientInSupervisorScope, loadSupervisorScope } from "@/lib/supervisor-client-scope";

/** Staff who may collect Traditional SE timesheet signatures when assigned / in scope. */
export function roleMayAccessSeTimesheetSignature(
  role: string | null | undefined
): boolean {
  return (
    isFieldSpecialistRole(role) ||
    isVocationalDirectorRole(role) ||
    isSupervisorRole(role) ||
    isAdminTierRole(role) ||
    isAccountantRole(role)
  );
}

export async function canAccessSeTimesheetSignature(
  admin: SupabaseClient,
  opts: { role: string; userId: string; clientId: string }
): Promise<boolean> {
  if (!roleMayAccessSeTimesheetSignature(opts.role)) return false;

  if (isAdminTierRole(opts.role) || isAccountantRole(opts.role)) {
    return isTraditionalSeClient(admin, opts.clientId);
  }

  const isSe = await isTraditionalSeClient(admin, opts.clientId);
  if (!isSe) return false;

  if (isFieldSpecialistRole(opts.role) || isVocationalDirectorRole(opts.role)) {
    return esIsAssignedToClient(opts.userId, opts.clientId);
  }

  if (isSupervisorRole(opts.role)) {
    if (await esIsAssignedToClient(opts.userId, opts.clientId)) return true;
    const scope = await loadSupervisorScope(admin, opts.userId);
    return clientInSupervisorScope(admin, scope, opts.clientId);
  }

  return false;
}

async function isTraditionalSeClient(
  admin: SupabaseClient,
  clientId: string
): Promise<boolean> {
  const { data: client } = await admin
    .from("clients")
    .select("id, current_service_id")
    .eq("id", clientId)
    .maybeSingle();
  if (!client?.current_service_id) return false;

  const { data: service } = await admin
    .from("services")
    .select("id, name, state")
    .eq("id", client.current_service_id as string)
    .maybeSingle();
  if (!service?.name) return false;

  return isTraditionalSupportedEmploymentService({
    id: service.id as string,
    name: service.name as string,
    state: (service.state as string | null) ?? null,
  });
}
