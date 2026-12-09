/**
 * prior_client_id linking helpers — chain walks, cycle checks, role gates.
 * Linking never reactivates archived clients (archived_at / stage untouched).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isAccountantRole, isAdminTierRole } from "./roles";
import { isMissingSchemaError } from "./schema-fallback";

/** Max hops when walking prior_client_id for earlier enrollment notes (A → B → C …). */
export const EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP = 8;

/** Same roles as authorization renewal (admin tier + Accounts). */
export function canLinkPriorEnrollment(role: string | null | undefined): boolean {
  return isAdminTierRole(role) || isAccountantRole(role);
}

/**
 * Walk prior_client_id starting from `startPriorId` (the first prior of current).
 * Returns ordered ids [immediatePrior, …, oldest] with depth cap and cycle break.
 */
export function walkPriorClientIdChain(opts: {
  currentId: string;
  /** Immediate prior of the current client (start of walk). */
  startPriorId: string | null | undefined;
  /** Map of enrollment id → its prior_client_id. */
  priorById: Record<string, string | null | undefined>;
  depthCap?: number;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>([opts.currentId]);
  let id = (opts.startPriorId ?? "").trim();
  const cap = opts.depthCap ?? EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP;
  let guard = 0;
  while (id && guard < cap) {
    guard += 1;
    if (seen.has(id)) break;
    seen.add(id);
    out.push(id);
    id = (opts.priorById[id] ?? "").trim();
  }
  return out;
}

/**
 * True when setting clientId.prior_client_id = proposedPriorId would create a cycle
 * (proposed prior's chain eventually reaches clientId, or self-link).
 */
export function priorEnrollmentLinkWouldCycle(opts: {
  clientId: string;
  proposedPriorId: string;
  priorById: Record<string, string | null | undefined>;
  depthCap?: number;
}): boolean {
  const clientId = opts.clientId.trim();
  let id = opts.proposedPriorId.trim();
  if (!clientId || !id) return true;
  if (clientId === id) return true;
  const seen = new Set<string>();
  const cap = opts.depthCap ?? EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP * 2;
  for (let i = 0; i < cap && id; i++) {
    if (id === clientId) return true;
    if (seen.has(id)) return true;
    seen.add(id);
    id = (opts.priorById[id] ?? "").trim();
  }
  return false;
}

export async function loadPriorClientIdMap(
  admin: SupabaseClient,
  seedIds: string[]
): Promise<Record<string, string | null>> {
  const map: Record<string, string | null> = {};
  const queue = [...new Set(seedIds.filter(Boolean))];
  let guard = 0;
  while (queue.length > 0 && guard < 40) {
    guard += 1;
    const chunk = queue.splice(0, 20);
    const { data, error } = await admin
      .from("clients")
      .select("id, prior_client_id")
      .in("id", chunk);
    if (error) {
      if (isMissingSchemaError(error.message)) return map;
      throw new Error(error.message);
    }
    for (const row of data ?? []) {
      const id = row.id as string;
      const prior = ((row.prior_client_id as string | null) ?? null)?.trim() || null;
      map[id] = prior;
      if (prior && !(prior in map)) queue.push(prior);
    }
  }
  return map;
}

/**
 * Set or clear prior_client_id without touching archived_at / stage / intake_status.
 * Prevents self-links and cycles. Audits client_intake_events.
 */
export async function setClientPriorEnrollmentLink(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    priorClientId: string | null;
    actorUserId: string;
    /** When true, prior must be archived or terminal-stage closed. */
    requireClosedPrior?: boolean;
    isPriorClosed?: (priorClientId: string) => Promise<
      { closed: true } | { closed: false; error: string }
    >;
  }
): Promise<{ ok: true; from: string | null; to: string | null } | { error: string }> {
  const clientId = opts.clientId.trim();
  const nextPrior = (opts.priorClientId ?? "").trim() || null;

  const { data: current, error: curErr } = await admin
    .from("clients")
    .select("id, prior_client_id")
    .eq("id", clientId)
    .maybeSingle();
  if (curErr) return { error: curErr.message };
  if (!current) return { error: "Client not found." };
  const from = ((current.prior_client_id as string | null) ?? null)?.trim() || null;

  if (nextPrior) {
    if (nextPrior === clientId) {
      return { error: "Cannot link a client to itself." };
    }
    const { data: prior, error: priorErr } = await admin
      .from("clients")
      .select("id, archived_at, intake_status, is_demo")
      .eq("id", nextPrior)
      .maybeSingle();
    if (priorErr) return { error: priorErr.message };
    if (!prior) return { error: "Earlier enrollment not found." };
    if (prior.is_demo === true) {
      return { error: "Cannot link to a demo enrollment." };
    }
    if ((prior.intake_status as string | null)?.toLowerCase() === "discarded") {
      return { error: "Cannot link to a discarded enrollment." };
    }
    if (opts.requireClosedPrior !== false && opts.isPriorClosed) {
      const closure = await opts.isPriorClosed(nextPrior);
      if (!closure.closed) return { error: closure.error };
    }

    const priorMap = await loadPriorClientIdMap(admin, [clientId, nextPrior]);
    if (
      priorEnrollmentLinkWouldCycle({
        clientId,
        proposedPriorId: nextPrior,
        priorById: priorMap,
      })
    ) {
      return { error: "That link would create a cycle in earlier enrollments." };
    }
  }

  if (from === nextPrior) {
    return { ok: true, from, to: nextPrior };
  }

  const { error } = await admin
    .from("clients")
    .update({ prior_client_id: nextPrior })
    .eq("id", clientId);
  if (error) {
    if (error.message.includes("prior_client_id")) {
      return {
        error:
          "Previous enrollment linking is not available yet. Apply the latest database migration.",
      };
    }
    return { error: error.message };
  }

  await admin.from("client_intake_events").insert({
    client_id: clientId,
    actor_user_id: opts.actorUserId,
    event_type: "prior_enrollment_linked",
    from_value: from,
    to_value: nextPrior,
    metadata: {
      source: "prior_enrollment_link",
      reactivated: false,
    },
  });

  return { ok: true, from, to: nextPrior };
}
