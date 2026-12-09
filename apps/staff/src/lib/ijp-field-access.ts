import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isAccountantRole,
  isAdminTierRole,
  isFieldSpecialistRole,
  isSupervisorRole,
  isVocationalDirectorRole,
} from "@wayfinder/supabase/roles";
import { esIsAssignedToClient } from "@/lib/es-caseload-data";
import { clientInSupervisorScope, loadSupervisorScope } from "@/lib/supervisor-client-scope";

/** Staff assigned to the client (field ES/TS / vocational director) plus Accounts / Admin may choose an open capture month. */
export function canPickIjpAttestationMonth(role: string | null | undefined): boolean {
  return (
    isAdminTierRole(role) ||
    isAccountantRole(role) ||
    isFieldSpecialistRole(role) ||
    isVocationalDirectorRole(role)
  );
}

export async function canAccessIjpClientSignature(
  admin: SupabaseClient,
  opts: { role: string; userId: string; clientId: string }
): Promise<boolean> {
  if (isAdminTierRole(opts.role) || isAccountantRole(opts.role)) return true;

  const { data: client } = await admin
    .from("clients")
    .select("id")
    .eq("id", opts.clientId)
    .maybeSingle();
  if (!client) return false;

  if (isFieldSpecialistRole(opts.role) || isVocationalDirectorRole(opts.role)) {
    // Assignment lives on es_client_assignments — clients has no es_user_id column.
    // Vocational directors keep director-wide views elsewhere; IJP signature is assigned-only.
    return esIsAssignedToClient(opts.userId, opts.clientId);
  }

  if (isSupervisorRole(opts.role)) {
    if (await esIsAssignedToClient(opts.userId, opts.clientId)) return true;
    const scope = await loadSupervisorScope(admin, opts.userId);
    return clientInSupervisorScope(admin, scope, opts.clientId);
  }

  return false;
}

/** Pure role gate used by tests — roles that can reach IJP when assigned (or supervisor scope). */
export function roleMayAccessAssignedIjpSignature(role: string | null | undefined): boolean {
  return (
    isFieldSpecialistRole(role) ||
    isVocationalDirectorRole(role) ||
    isSupervisorRole(role) ||
    isAdminTierRole(role) ||
    isAccountantRole(role)
  );
}
