import type { SupabaseClient } from "@supabase/supabase-js";
import { rendezvousSchema } from "@/lib/supabase/admin";

export type OpenScheduleRow = {
  id: string;
  staff_user_id: string;
  slug: string;
  display_name: string | null;
  enabled: boolean;
  meeting_length_minutes?: number;
  buffer_minutes?: number;
  min_notice_hours?: number;
  booking_window_days?: number;
  default_location?: string | null;
  removed_at?: string | null;
};

function isMissingRemovedAtColumn(message: string): boolean {
  return /removed_at/i.test(message);
}

/**
 * Active (not soft-removed) schedules. Degrades safely when `removed_at` has
 * not been migrated yet — treats every row as not removed.
 */
export async function listActiveStaffSchedules(
  admin: SupabaseClient,
  opts?: { enabledOnly?: boolean; staffUserIds?: string[] }
): Promise<OpenScheduleRow[]> {
  const db = rendezvousSchema(admin);
  const enabledOnly = opts?.enabledOnly === true;
  const staffUserIds = opts?.staffUserIds?.filter(Boolean);

  let query = db.from("staff_schedules").select("*").order("slug");
  if (enabledOnly) query = query.eq("enabled", true);
  if (staffUserIds && staffUserIds.length > 0) {
    query = query.in("staff_user_id", staffUserIds);
  }

  const first = await query;
  let rows: Array<Record<string, unknown>> = [];
  if (first.error) {
    if (!isMissingRemovedAtColumn(first.error.message)) {
      throw new Error(`staff_schedules read failed: ${first.error.message}`);
    }
    // Should not happen for select("*") before migration — removed_at only
    // appears after the column exists. Re-throw unexpected failures.
    throw new Error(`staff_schedules read failed: ${first.error.message}`);
  } else {
    rows = ((first.data ?? []) as Array<Record<string, unknown>>).filter(
      (row) => !("removed_at" in row) || row.removed_at == null
    );
  }

  return rows.map((row) => ({
    id: row.id as string,
    staff_user_id: row.staff_user_id as string,
    slug: row.slug as string,
    display_name: (row.display_name as string | null) ?? null,
    enabled: Boolean(row.enabled),
    meeting_length_minutes: Number(row.meeting_length_minutes ?? 60),
    buffer_minutes: Number(row.buffer_minutes ?? 0),
    min_notice_hours: Number(row.min_notice_hours ?? 24),
    booking_window_days: Number(row.booking_window_days ?? 14),
    default_location: (row.default_location as string | null) ?? null,
    removed_at: (row.removed_at as string | null | undefined) ?? null,
  }));
}

/** Staff user IDs with Open (enabled) and not soft-removed schedules. */
export async function listOpenScheduleStaffUserIds(
  admin: SupabaseClient,
  staffUserIds?: string[]
): Promise<string[]> {
  const rows = await listActiveStaffSchedules(admin, {
    enabledOnly: true,
    staffUserIds,
  });
  return Array.from(new Set(rows.map((r) => r.staff_user_id).filter(Boolean)));
}

/**
 * Keep the viewer always, and other IDs only when they have an Open schedule.
 */
export async function retainSelfOrOpenScheduleIds(
  admin: SupabaseClient,
  opts: { viewerUserId: string; candidateIds: string[] }
): Promise<string[]> {
  const unique = Array.from(new Set(opts.candidateIds.filter(Boolean)));
  if (unique.length === 0) {
    return opts.viewerUserId ? [opts.viewerUserId] : [];
  }
  const openIds = new Set(
    await listOpenScheduleStaffUserIds(admin, unique)
  );
  const retained = unique.filter(
    (id) => id === opts.viewerUserId || openIds.has(id)
  );
  if (opts.viewerUserId && !retained.includes(opts.viewerUserId)) {
    retained.push(opts.viewerUserId);
  }
  return retained;
}

/**
 * Soft-remove a schedule: set removed_at + enabled=false.
 * Falls back to enabled=false only when the migration column is missing.
 */
export async function softRemoveStaffSchedule(
  admin: SupabaseClient,
  scheduleId: string
): Promise<{ mode: "archived" | "closed_fallback" }> {
  const db = rendezvousSchema(admin);
  const archived = await db
    .from("staff_schedules")
    .update({
      removed_at: new Date().toISOString(),
      enabled: false,
    })
    .eq("id", scheduleId)
    .select("id")
    .maybeSingle();

  if (!archived.error) {
    return { mode: "archived" };
  }
  if (!isMissingRemovedAtColumn(archived.error.message)) {
    throw new Error(`soft-remove failed: ${archived.error.message}`);
  }

  const fallback = await db
    .from("staff_schedules")
    .update({ enabled: false })
    .eq("id", scheduleId)
    .select("id")
    .maybeSingle();
  if (fallback.error) {
    throw new Error(`soft-remove fallback failed: ${fallback.error.message}`);
  }
  return { mode: "closed_fallback" };
}
