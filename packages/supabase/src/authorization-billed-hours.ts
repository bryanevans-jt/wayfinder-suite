import {
  entryCountsTowardClientBillableWithActivity,
  parseServiceActivityTypeEmbed,
  type ClientBillableEntry,
} from "./client-billable";
import { roundIjpLineHoursFromMinutes } from "./ijp-billing-lines";

/** Sum of half-hour-rounded billable line hours (IJP Billing line rounding). */
export function sumAuthorizationBilledHoursFromEntries(
  entries: Array<
    ClientBillableEntry & {
      status?: string | null;
      service_activity_types?:
        | { code?: string | null; counts_toward_client_billable?: boolean | null }
        | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
        | null;
    }
  >
): number {
  let sum = 0;
  for (const entry of entries) {
    if ((entry.status ?? "").toLowerCase() === "rejected") continue;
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
    if (!entryCountsTowardClientBillableWithActivity(entry, activity)) continue;
    sum += roundIjpLineHoursFromMinutes(entry.duration_minutes);
  }
  return Math.round(sum * 2) / 2;
}