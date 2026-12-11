/**
 * Human Audit Activity logging for specialist caseload assignment changes.
 * Writes `client_intake_events` with event_type `es_assignment_changed`.
 * Separate from KRA history (`es_client_assignment_events`).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const ES_ASSIGNMENT_CHANGED_EVENT_TYPE = "es_assignment_changed" as const;

export type EsAssignmentAuditSource =
  | "portal_clients"
  | "portal_assignments"
  | "hospitality_client_es"
  | "referral_field_specialist"
  | "referral_intake"
  | "assignClientCaseload"
  | "releaseStaffCaseload"
  | "client_create"
  | "client_bulk_import"
  | (string & {});

/**
 * Record a before → after specialist assignment change for Audit Activity.
 * Skips no-ops (same before/after). Failures are logged, never thrown.
 */
export async function recordEsAssignmentChangedEvent(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    beforeEsUserId: string | null | undefined;
    afterEsUserId: string | null | undefined;
    actorUserId?: string | null;
    source: EsAssignmentAuditSource;
    metadata?: Record<string, unknown>;
  }
): Promise<boolean> {
  const before = (opts.beforeEsUserId ?? "").trim() || null;
  const after = (opts.afterEsUserId ?? "").trim() || null;
  if (before === after) return false;

  const { error } = await admin.from("client_intake_events").insert({
    client_id: opts.clientId,
    actor_user_id: opts.actorUserId ?? null,
    event_type: ES_ASSIGNMENT_CHANGED_EVENT_TYPE,
    from_value: before,
    to_value: after,
    metadata: {
      source: opts.source,
      ...(opts.metadata ?? {}),
    },
  });
  if (error) {
    console.error("[client_intake_events] es_assignment_changed insert failed:", error.message);
    return false;
  }
  return true;
}

/** Stable dedupe key for merging intake audits with historical KRA assignment events. */
export function esAssignmentAuditDedupeKey(opts: {
  clientId: string;
  afterEsUserId: string | null | undefined;
  createdAtIso: string;
}): string {
  const after = (opts.afterEsUserId ?? "").trim() || "none";
  const day = (opts.createdAtIso ?? "").slice(0, 10);
  return `${opts.clientId}|${after}|${day}`;
}

export type AssignmentAuditMergeInput = {
  id: string;
  clientId: string;
  afterEsUserId: string | null | undefined;
  createdAtIso: string;
  /** Prefer intake (`client_intake_events`) over historical KRA rows. */
  prefer: boolean;
};

/** Dedupe intake + historical KRA assignment events (prefer intake when both exist). */
export function mergeAssignmentAuditEvents(
  events: readonly AssignmentAuditMergeInput[]
): AssignmentAuditMergeInput[] {
  const sorted = [...events].sort((a, b) => {
    if (a.prefer !== b.prefer) return a.prefer ? -1 : 1;
    return b.createdAtIso.localeCompare(a.createdAtIso);
  });
  const seen = new Set<string>();
  const out: AssignmentAuditMergeInput[] = [];
  for (const event of sorted) {
    const key = esAssignmentAuditDedupeKey({
      clientId: event.clientId,
      afterEsUserId: event.afterEsUserId,
      createdAtIso: event.createdAtIso,
    });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(event);
  }
  return out;
}
