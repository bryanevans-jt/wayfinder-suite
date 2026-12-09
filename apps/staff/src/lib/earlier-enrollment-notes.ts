/**
 * Read-only earlier enrollment contact notes for a client's profile.
 * Walks prior_client_id and participant sibling enrollments; never grants write
 * access and never unarchives. Excludes demo and discarded rows.
 */

import {
  buildClientActivityFeed,
  type ClientActivityFeedItem,
} from "@wayfinder/branding";
import { buildClientActivityFkIds } from "@wayfinder/supabase/client-activity-fk";
import { listContactLogsForClientIds } from "@wayfinder/supabase/contact-logs-query";
import type { SupabaseClient } from "@supabase/supabase-js";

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
  intake_status?: string | null;
  is_demo?: boolean | null;
  archived_at?: string | null;
  created_at?: string | null;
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
      "id, full_name, contact_email, user_id, profile_id, participant_id, prior_client_id, intake_status, is_demo, archived_at, created_at"
    )
    .eq("id", clientId)
    .maybeSingle();
  if (!full.error && full.data) return full.data as EnrollmentRow;

  const core = await admin
    .from("clients")
    .select(
      "id, full_name, contact_email, user_id, profile_id, prior_client_id, intake_status, archived_at, created_at"
    )
    .eq("id", clientId)
    .maybeSingle();
  if (core.error || !core.data) return null;
  return {
    ...(core.data as EnrollmentRow),
    participant_id: null,
    is_demo: null,
  };
}

/**
 * Collect earlier enrollment client ids (prior chain + same participant, earlier created_at).
 */
export async function resolveEarlierEnrollmentClientIds(
  admin: SupabaseClient,
  current: EnrollmentRow
): Promise<EnrollmentRow[]> {
  const byId = new Map<string, EnrollmentRow>();

  let priorId = (current.prior_client_id ?? "").trim();
  let guard = 0;
  while (priorId && guard < 8) {
    guard += 1;
    if (priorId === current.id || byId.has(priorId)) break;
    const row = await loadEnrollmentRow(admin, priorId);
    if (!row || enrollmentExcluded(row)) break;
    byId.set(row.id, row);
    priorId = (row.prior_client_id ?? "").trim();
  }

  const participantId = (current.participant_id ?? "").trim();
  if (participantId) {
    const siblings = await admin
      .from("clients")
      .select(
        "id, full_name, contact_email, user_id, profile_id, participant_id, prior_client_id, intake_status, is_demo, archived_at, created_at"
      )
      .eq("participant_id", participantId)
      .neq("id", current.id)
      .limit(20);
    if (!siblings.error) {
      const currentCreated = (current.created_at ?? "").trim();
      for (const row of (siblings.data ?? []) as EnrollmentRow[]) {
        if (enrollmentExcluded(row)) continue;
        if (currentCreated && (row.created_at ?? "") >= currentCreated) continue;
        byId.set(row.id, row);
      }
    }
  }

  return [...byId.values()].sort((a, b) =>
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
  );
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
      label:
        row.full_name?.trim() ||
        row.contact_email ||
        `Earlier enrollment ${row.id.slice(0, 8)}`,
      feed,
    });
  }

  return blocks;
}
