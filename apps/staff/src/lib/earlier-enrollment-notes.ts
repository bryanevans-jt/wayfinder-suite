/**
 * Read-only earlier enrollment contact notes for a client's profile.
 * Walks the full prior_client_id chain (A → B → C) with a depth cap, plus
 * earlier participant siblings. Never grants write access and never unarchives.
 * Excludes demo and discarded rows. Billing/exports stay on the current client_id only.
 */

import {
  buildClientActivityFeed,
  type ClientActivityFeedItem,
} from "@wayfinder/branding";
import { buildClientActivityFkIds } from "@wayfinder/supabase/client-activity-fk";
import {
  listContactLogLinkedTimeEntries,
  mapContactLogTimelineBilledHours,
} from "@wayfinder/supabase/contact-log-billed-hours";
import { listContactLogsForClientIds } from "@wayfinder/supabase/contact-logs-query";
import {
  EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP,
  walkPriorClientIdChain,
} from "@wayfinder/supabase/prior-enrollment-link";
import type { SupabaseClient } from "@supabase/supabase-js";

export { EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP, walkPriorClientIdChain };

export type EarlierEnrollmentNotesBlock = {
  clientId: string;
  label: string;
  feed: ClientActivityFeedItem[];
};

type EnrollmentRow = {
  id: string;
  full_name?: string | null;
  contact_email?: string | null;
  user_id?: string | null;
  profile_id?: string | null;
  participant_id?: string | null;
  prior_client_id?: string | null;
  current_service_id?: string | null;
  intake_status?: string | null;
  is_demo?: boolean | null;
  archived_at?: string | null;
  created_at?: string | null;
  service_name?: string | null;
};

function enrollmentExcluded(row: EnrollmentRow): boolean {
  if (row.is_demo === true) return true;
  if ((row.intake_status ?? "").trim().toLowerCase() === "discarded") return true;
  return false;
}

async function loadEnrollmentRow(
  admin: SupabaseClient,
  clientId: string
): Promise<EnrollmentRow | null> {
  const full = await admin
    .from("clients")
    .select(
      "id, full_name, contact_email, user_id, profile_id, participant_id, prior_client_id, current_service_id, intake_status, is_demo, archived_at, created_at"
    )
    .eq("id", clientId)
    .maybeSingle();
  if (!full.error && full.data) {
    return { ...(full.data as EnrollmentRow), service_name: null };
  }

  const core = await admin
    .from("clients")
    .select(
      "id, full_name, contact_email, user_id, profile_id, prior_client_id, current_service_id, intake_status, archived_at, created_at"
    )
    .eq("id", clientId)
    .maybeSingle();
  if (core.error || !core.data) return null;
  return {
    ...(core.data as EnrollmentRow),
    participant_id: null,
    is_demo: null,
    service_name: null,
  };
}

async function attachServiceNames(
  admin: SupabaseClient,
  rows: EnrollmentRow[]
): Promise<EnrollmentRow[]> {
  const serviceIds = [
    ...new Set(
      rows
        .map((r) => (r.current_service_id ?? "").trim())
        .filter(Boolean)
    ),
  ];
  if (serviceIds.length === 0) return rows;
  const { data } = await admin.from("services").select("id, name").in("id", serviceIds);
  const names = new Map(
    (data ?? []).map((s) => [s.id as string, (s.name as string | null) ?? null])
  );
  return rows.map((r) => ({
    ...r,
    service_name: r.current_service_id ? names.get(r.current_service_id) ?? null : null,
  }));
}

/**
 * Collect earlier enrollment client ids (full prior_client_id chain + same participant, earlier created_at).
 */
export async function resolveEarlierEnrollmentClientIds(
  admin: SupabaseClient,
  current: EnrollmentRow
): Promise<EnrollmentRow[]> {
  const byId = new Map<string, EnrollmentRow>();
  const priorById: Record<string, string | null | undefined> = {
    [current.id]: current.prior_client_id ?? null,
  };

  // Prefetch chain hop-by-hop so walkPriorClientIdChain can order the ids.
  let probe = (current.prior_client_id ?? "").trim();
  let guard = 0;
  while (probe && guard < EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP) {
    guard += 1;
    if (probe === current.id || byId.has(probe)) break;
    const row = await loadEnrollmentRow(admin, probe);
    if (!row || enrollmentExcluded(row)) break;
    byId.set(row.id, row);
    priorById[row.id] = row.prior_client_id ?? null;
    probe = (row.prior_client_id ?? "").trim();
  }

  const chainIds = walkPriorClientIdChain({
    currentId: current.id,
    startPriorId: current.prior_client_id,
    priorById,
    depthCap: EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP,
  });
  // Keep only chain rows that loaded successfully (order preserved by chainIds).
  const ordered: EnrollmentRow[] = [];
  for (const id of chainIds) {
    const row = byId.get(id);
    if (row) ordered.push(row);
  }

  const participantId = (current.participant_id ?? "").trim();
  if (participantId) {
    const siblings = await admin
      .from("clients")
      .select(
        "id, full_name, contact_email, user_id, profile_id, participant_id, prior_client_id, current_service_id, intake_status, is_demo, archived_at, created_at"
      )
      .eq("participant_id", participantId)
      .neq("id", current.id)
      .limit(20);
    if (!siblings.error) {
      const currentCreated = (current.created_at ?? "").trim();
      for (const row of (siblings.data ?? []) as EnrollmentRow[]) {
        if (enrollmentExcluded(row)) continue;
        if (currentCreated && (row.created_at ?? "") >= currentCreated) continue;
        if (byId.has(row.id)) continue;
        byId.set(row.id, row);
        ordered.push(row);
      }
    }
  }

  const sorted = ordered.sort((a, b) =>
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
  );
  return attachServiceNames(admin, sorted);
}

function enrollmentLabel(row: EnrollmentRow): string {
  const name =
    row.full_name?.trim() || row.contact_email || `Enrollment ${row.id.slice(0, 8)}`;
  const service = (row.service_name ?? "").trim();
  if (service) return `${name} · ${service}`;
  return name;
}

export async function loadEarlierEnrollmentNotesBlocks(
  admin: SupabaseClient,
  currentClient: EnrollmentRow
): Promise<EarlierEnrollmentNotesBlock[]> {
  const earlier = await resolveEarlierEnrollmentClientIds(admin, currentClient);
  const blocks: EarlierEnrollmentNotesBlock[] = [];

  for (const row of earlier) {
    const fks = buildClientActivityFkIds(row);
    if (fks.length === 0) continue;
    const priorLogs = await listContactLogsForClientIds(admin, fks, {
      orderAscending: true,
    }).catch(() => []);
    const billedByLogId = mapContactLogTimelineBilledHours(
      await listContactLogLinkedTimeEntries(
        admin,
        priorLogs.map((log) => log.id)
      )
    );
    const { data: priorStages } = await admin
      .from("client_stage_events")
      .select("id, created_at, milestone_id, service_milestones(title)")
      .in("client_id", fks)
      .order("created_at", { ascending: true });
    const { data: priorApps } = await admin
      .from("applications")
      .select(
        "id, status, status_other_reason, company_name, notes, created_at, employer_id, employers(name)"
      )
      .in("client_id", fks)
      .order("created_at", { ascending: true });

    const feed = buildClientActivityFeed({
      logs: priorLogs.map((log) => ({
        id: log.id,
        created_at: log.created_at,
        public_outcome: log.public_outcome ?? log.outcome,
        notes: log.notes,
        logged_by: log.logged_by,
        billed_hours: billedByLogId.get(log.id) ?? null,
      })) as Parameters<typeof buildClientActivityFeed>[0]["logs"],
      stageEvents: (priorStages ?? []) as Parameters<
        typeof buildClientActivityFeed
      >[0]["stageEvents"],
      applications: (priorApps ?? []) as Parameters<
        typeof buildClientActivityFeed
      >[0]["applications"],
      meetings: [],
    });

    if (feed.length === 0) continue;

    blocks.push({
      clientId: row.id,
      label: enrollmentLabel(row),
      feed,
    });
  }

  return blocks;
}
