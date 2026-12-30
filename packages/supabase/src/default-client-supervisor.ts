import type { SupabaseClient } from "@supabase/supabase-js";
import { canAssignAsClientSupervisor } from "./roles";

/**
 * Deterministic pick among candidate ids (sorted ascending).
 * Returns null when the list is empty.
 */
export function pickDeterministicUserId(ids: readonly string[]): string | null {
  const cleaned = [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
  return cleaned[0] ?? null;
}

/**
 * Among active vocational directors, pick one deterministically by id.
 * Returns null when none are active.
 */
export function selectActiveVocationalDirectorId(
  rows: ReadonlyArray<{ id: string; is_active?: boolean | null }>
): string | null {
  const activeIds = rows
    .filter((row) => row.is_active !== false)
    .map((row) => row.id);
  return pickDeterministicUserId(activeIds);
}

/**
 * Prefer linked supervisors whose role may be stored as clients.supervisor_user_id,
 * then fall back to the org default vocational director id when provided.
 */
export function resolveClientSupervisorFromCandidates(opts: {
  linkedProfiles: ReadonlyArray<{
    id: string;
    role: string | null | undefined;
    is_active?: boolean | null;
  }>;
  preferredUserIds?: readonly string[];
  defaultVocationalDirectorId?: string | null;
}): string | null {
  const preferred = new Set(
    (opts.preferredUserIds ?? []).map((id) => id.trim()).filter(Boolean)
  );
  const activeLinked = opts.linkedProfiles.filter(
    (p) => p.is_active !== false && canAssignAsClientSupervisor(p.role)
  );

  if (preferred.size > 0) {
    const inPreferred = activeLinked.filter((p) => preferred.has(p.id));
    const picked = pickDeterministicUserId(inPreferred.map((p) => p.id));
    if (picked) return picked;
  }

  const fromLinks = pickDeterministicUserId(activeLinked.map((p) => p.id));
  if (fromLinks) return fromLinks;

  const fallback = (opts.defaultVocationalDirectorId ?? "").trim();
  return fallback || null;
}

/**
 * Default supervising staff for new clients / new ES·TS assignments.
 * Looked up at runtime by active `vocational_director` role (no hardcoded user id).
 * If multiple are active, picks deterministically by id; if none, returns null.
 */
export async function resolveDefaultClientSupervisorUserId(
  admin: SupabaseClient
): Promise<string | null> {
  const { data, error } = await admin
    .from("profiles")
    .select("id, is_active")
    .eq("role", "vocational_director")
    .eq("is_active", true);

  if (error) {
    console.error("resolveDefaultClientSupervisorUserId:", error.message);
    return null;
  }

  return selectActiveVocationalDirectorId(
    (data ?? []).map((row) => ({
      id: row.id as string,
      is_active: row.is_active as boolean | null | undefined,
    }))
  );
}

/**
 * Persist the org default supervisor when the client has none.
 * Never overwrites a non-empty saved supervisor.
 */
export async function ensureClientDefaultSupervisor(
  admin: SupabaseClient,
  clientId: string
): Promise<string | null> {
  const id = clientId.trim();
  if (!id) return null;

  const { data: client, error: loadErr } = await admin
    .from("clients")
    .select("supervisor_user_id")
    .eq("id", id)
    .maybeSingle();

  if (loadErr) {
    if (/supervisor_user_id|does not exist|schema cache/i.test(loadErr.message)) {
      return null;
    }
    console.error("ensureClientDefaultSupervisor load:", loadErr.message);
    return null;
  }
  if (!client) return null;

  const existing = ((client.supervisor_user_id as string | null) ?? "").trim();
  if (existing) return existing;

  const supervisorId = await resolveDefaultClientSupervisorUserId(admin);
  if (!supervisorId) return null;

  const { error: updErr } = await admin
    .from("clients")
    .update({
      supervisor_user_id: supervisorId,
      last_activity_at: new Date().toISOString(),
    })
    .eq("id", id)
    .is("supervisor_user_id", null);

  if (updErr && !/supervisor_user_id|does not exist|schema cache/i.test(updErr.message)) {
    console.error("ensureClientDefaultSupervisor update:", updErr.message);
    return null;
  }

  return supervisorId;
}
