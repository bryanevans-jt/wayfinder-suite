import { formatBillableHours } from "@wayfinder/supabase/client-billable";
import { fetchAllPostgrestRows } from "@wayfinder/supabase/postgrest-fetch-all";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SeTimesheetSourceEntry } from "@/lib/gvra-se-timesheet-autofill";

const MONTH_KEY_RE = /^\d{4}-\d{2}$/;

export function calendarMonthBoundsFromKey(monthKey: string): { start: string; end: string } {
  const trimmed = monthKey.trim();
  if (!MONTH_KEY_RE.test(trimmed)) {
    throw new Error("Invalid month (expected YYYY-MM)");
  }
  const [y, m] = trimmed.split("-").map(Number);
  const start = `${trimmed}-01`;
  const lastDayUtc = new Date(Date.UTC(y, m, 0, 12, 0, 0));
  const end = `${lastDayUtc.getUTCFullYear()}-${String(lastDayUtc.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDayUtc.getUTCDate()).padStart(2, "0")}`;
  return { start, end };
}

type RawTimeEntryRow = {
  id: string;
  service_date: string;
  duration_minutes: number;
  service_start_at: string | null;
  service_end_at: string | null;
  created_at: string | null;
  linked_source_type: string | null;
  linked_source_id: string | null;
  client_present: boolean | null;
  delivery_mode: string | null;
  service_activity_types:
    | { counts_toward_client_billable?: boolean }
    | { counts_toward_client_billable?: boolean }[]
    | null;
};

const TIME_ENTRY_SELECT = `
  id,
  service_date,
  duration_minutes,
  service_start_at,
  service_end_at,
  created_at,
  linked_source_type,
  linked_source_id,
  client_present,
  delivery_mode,
  service_activity_types ( counts_toward_client_billable )
`;

/** All team members' time entries for one client in a calendar month (excludes rejected). */
export async function loadSeTimesheetSourceEntriesForClientMonth(
  admin: SupabaseClient,
  clientId: string,
  monthKey: string
): Promise<SeTimesheetSourceEntry[]> {
  const { start, end } = calendarMonthBoundsFromKey(monthKey);
  const data = await fetchAllPostgrestRows<RawTimeEntryRow>(
    admin,
    "es_time_entries",
    TIME_ENTRY_SELECT,
    {
      order: [
        { column: "service_date", ascending: true },
        { column: "created_at", ascending: true },
        { column: "id", ascending: true },
      ],
      applyFilters: (query) =>
        query
          .eq("client_id", clientId)
          .gte("service_date", start)
          .lte("service_date", end)
          .neq("status", "rejected"),
    }
  );

  return (data ?? []).map((row) => ({
    service_date: row.service_date,
    duration_minutes: Number(row.duration_minutes) || 0,
    service_start_at: row.service_start_at ?? null,
    service_end_at: row.service_end_at ?? null,
    created_at: row.created_at ?? null,
    client_present: row.client_present ?? null,
    delivery_mode: row.delivery_mode ?? null,
    linked_source_type: row.linked_source_type ?? null,
    linked_source_id: row.linked_source_id ?? null,
  }));
}

/** Currently assigned specialist display name (blank when none). */
export async function loadClientAssignedSpecialistName(
  admin: SupabaseClient,
  clientId: string
): Promise<string> {
  const { data: links } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", clientId)
    .limit(1);
  const assigneeId = (links?.[0]?.es_user_id as string | undefined)?.trim();
  if (!assigneeId) return "";

  const { data: profile } = await admin
    .from("profiles")
    .select("full_name, first_name, last_name")
    .eq("id", assigneeId)
    .maybeSingle();

  const full = (profile?.full_name as string | undefined)?.trim();
  if (full) return full;
  const first = (profile?.first_name as string | undefined)?.trim() ?? "";
  const last = (profile?.last_name as string | undefined)?.trim() ?? "";
  const combined = `${first} ${last}`.trim();
  return combined;
}

/** Format minutes for review UI hour column. */
export function formatReviewRowHours(minutes: number | null): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return "";
  return formatBillableHours(minutes);
}