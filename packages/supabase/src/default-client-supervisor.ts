import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveAuthUserIdByEmail } from "./link-client-auth";
import { canAssignAsClientSupervisor } from "./roles";

/**
 * Default supervising staff stamped on new clients when none is chosen.
 * Resolved by email at runtime (Director of Development & Vocational Services).
 */
export const DEFAULT_CLIENT_SUPERVISOR_EMAIL =
  "victoria.beil@thejoshuatree.org";

export async function resolveDefaultClientSupervisorUserId(
  admin: SupabaseClient
): Promise<string | null> {
  const userId = await resolveAuthUserIdByEmail(
    admin,
    DEFAULT_CLIENT_SUPERVISOR_EMAIL.trim().toLowerCase()
  );
  if (!userId) return null;

  const { data: profile } = await admin
    .from("profiles")
    .select("id, role, is_active")
    .eq("id", userId)
    .maybeSingle();

  if (!profile || profile.is_active === false) return null;
  if (!canAssignAsClientSupervisor(profile.role as string)) return null;
  return userId;
}
