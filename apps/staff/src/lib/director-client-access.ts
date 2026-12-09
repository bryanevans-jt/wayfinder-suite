import type { SupabaseClient } from "@supabase/supabase-js";
import {
  directorMayEditClientCasework,
  directorVisibleStaffRoles,
  vocationalDirectorMaySeeClient,
} from "@wayfinder/supabase/director-scope";
import {
  isDirectorRole,
  isTransitionDirectorRole,
  isVocationalDirectorRole,
  normalizeRole,
} from "@wayfinder/supabase/roles";
import { isArchivedClient, isPendingArchive } from "@wayfinder/supabase/client-archive";

/** True when the client is archived or pending archive (never reactivate via reassignment). */
export function clientAssignmentLockedByArchive(
  archivedAt: string | null | undefined
): boolean {
  return isArchivedClient(archivedAt) || isPendingArchive(archivedAt);
}

/**
 * App-layer director casework access (service-role). Safe before SQL migration:
 * vocational = all clients except discarded/demo (archived OK);
 * transition = assignee/supervisor in scope.
 */
export async function directorCanAccessClient(
  admin: SupabaseClient,
  directorRole: string | null | undefined,
  clientId: string
): Promise<boolean> {
  if (!isDirectorRole(directorRole)) return false;
  if (isVocationalDirectorRole(directorRole)) {
    const { data } = await admin
      .from("clients")
      .select("id, is_demo, intake_status")
      .eq("id", clientId)
      .maybeSingle();
    if (!data?.id) return false;
    return vocationalDirectorMaySeeClient({
      isDemo: data.is_demo as boolean | null,
      intakeStatus: data.intake_status as string | null,
    });
  }
  if (!isTransitionDirectorRole(directorRole)) return false;

  const scopeRoles = [...directorVisibleStaffRoles(directorRole)];
  const { data: links } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", clientId);
  const assigneeIds = [...new Set((links ?? []).map((l) => l.es_user_id as string))];

  let assigneeRoles: string[] = [];
  if (assigneeIds.length > 0) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, role")
      .in("id", assigneeIds);
    assigneeRoles = (profiles ?? []).map((p) => normalizeRole(p.role as string));
  }

  const { data: client } = await admin
    .from("clients")
    .select("supervisor_user_id")
    .eq("id", clientId)
    .maybeSingle();
  let supervisorRole: string | null = null;
  const supervisorId = (client?.supervisor_user_id as string | null) ?? null;
  if (supervisorId) {
    const { data: supervisor } = await admin
      .from("profiles")
      .select("role")
      .eq("id", supervisorId)
      .maybeSingle();
    supervisorRole = normalizeRole(supervisor?.role as string | null) || null;
  }

  // If supervisor_user_id is set but we only know they are in scope by id membership:
  if (supervisorId && scopeRoles.length > 0) {
    const { data: inScope } = await admin
      .from("profiles")
      .select("id")
      .eq("id", supervisorId)
      .in("role", scopeRoles)
      .maybeSingle();
    if (inScope?.id) {
      return true;
    }
  }

  return directorMayEditClientCasework({
    directorRole,
    assigneeRoles,
    supervisorRole,
  });
}

/** Current es_client assignee user IDs for a client (may be multiple / co-assigned). */
export async function loadClientEsAssigneeIds(
  admin: SupabaseClient,
  clientId: string
): Promise<string[]> {
  const { data } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", clientId);
  return [...new Set((data ?? []).map((row) => row.es_user_id as string).filter(Boolean))];
}

/**
 * True when assigning `nextEsUserId` would replace at least one different existing assignee.
 * Used to require UI confirmation before clearing co-assignments.
 */
export function esClientReassignmentNeedsConfirm(opts: {
  currentAssigneeIds: string[];
  nextEsUserId: string | null;
}): boolean {
  const current = opts.currentAssigneeIds.filter(Boolean);
  if (current.length === 0) return false;
  if (!opts.nextEsUserId) return true;
  if (current.length > 1) return true;
  return current[0] !== opts.nextEsUserId;
}
