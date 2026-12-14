import type { SupabaseClient } from "@supabase/supabase-js";
import { formatAuthorizationHoursAmount } from "./authorization-billed-hours";
import {
  entryCountsTowardClientBillableWithActivity,
  parseServiceActivityTypeEmbed,
  type ClientBillableEntry,
} from "./client-billable";
import { roundIjpLineHoursFromMinutes } from "./ijp-billing-lines";

export type ContactLogLinkedTimeEntry = ClientBillableEntry & {
  linked_source_id?: string | null;
  status?: string | null;
  service_activity_types?:
    | { code?: string | null; counts_toward_client_billable?: boolean | null }
    | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
    | null;
};

/**
 * Half-hour-rounded billed hours for a contact-log-linked time entry on the
 * staff Activity Timeline, or null when the card should show nothing.
 *
 * Aligns with sumAuthorizationBilledHoursFromEntries (skips rejected +
 * non-counting activity) and also excludes drafts. Zero after rounding → null.
 */
export function contactLogTimelineBilledHours(
  entry: ContactLogLinkedTimeEntry | null | undefined
): number | null {
  if (!entry) return null;
  const status = (entry.status ?? "").toLowerCase();
  if (status === "draft" || status === "rejected") return null;

  const rawActivity = entry.service_activity_types ?? null;
  const normalizedActivity =
    rawActivity == null
      ? null
      : Array.isArray(rawActivity)
        ? rawActivity[0]
          ? {
              code: rawActivity[0].code ?? "",
              counts_toward_client_billable:
                rawActivity[0].counts_toward_client_billable ?? undefined,
            }
          : null
        : {
            code: rawActivity.code ?? "",
            counts_toward_client_billable:
              rawActivity.counts_toward_client_billable ?? undefined,
          };
  const activity = parseServiceActivityTypeEmbed(normalizedActivity);
  if (!entryCountsTowardClientBillableWithActivity(entry, activity)) return null;

  const hours = roundIjpLineHoursFromMinutes(entry.duration_minutes);
  if (hours <= 0) return null;
  return hours;
}

/** Map contact_log id → display hours for timeline cards (one entry per log). */
export function mapContactLogTimelineBilledHours(
  entries: ContactLogLinkedTimeEntry[]
): Map<string, number> {
  const out = new Map<string, number>();
  for (const entry of entries) {
    const logId = (entry.linked_source_id ?? "").trim();
    if (!logId) continue;
    const hours = contactLogTimelineBilledHours(entry);
    if (hours == null) continue;
    out.set(logId, hours);
  }
  return out;
}

/** "1 hr billed" / "1.5 hrs billed" — same half-hour amount formatting as auth usage. */
export function formatContactLogBilledHoursLabel(hours: number): string {
  const amount = formatAuthorizationHoursAmount(hours);
  return amount === "1" ? "1 hr billed" : `${amount} hrs billed`;
}

/**
 * One batched query for linked es_time_entries on the given contact_log ids.
 * Does not filter by status here — mapping decides what displays.
 */
export async function listContactLogLinkedTimeEntries(
  admin: SupabaseClient,
  contactLogIds: string[]
): Promise<ContactLogLinkedTimeEntry[]> {
  const ids = [...new Set(contactLogIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return [];

  const { data, error } = await admin
    .from("es_time_entries")
    .select(
      `linked_source_id, duration_minutes, status, flags,
       service_activity_types ( code, counts_toward_client_billable )`
    )
    .eq("linked_source_type", "contact_log")
    .in("linked_source_id", ids);

  if (error) {
    console.error("listContactLogLinkedTimeEntries:", error.message);
    return [];
  }

  return (data ?? []) as ContactLogLinkedTimeEntry[];
}
