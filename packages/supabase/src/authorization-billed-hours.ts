import {
  entryCountsTowardClientBillableWithActivity,
  parseServiceActivityTypeEmbed,
  type ClientBillableEntry,
} from "./client-billable";
import { roundIjpLineHoursFromMinutes } from "./ijp-billing-lines";

/**
 * Authorization billed-hours counting never includes service dates before this
 * America/New_York calendar day (inclusive floor on service_date YYYY-MM-DD).
 */
export const AUTHORIZATION_BILLED_HOURS_FLOOR_YMD = "2026-12-01";

/**
 * Count start = later of authorization start and the Dec 1, 2026 floor.
 * Blank start → floor only.
 */
export function authorizationBilledHoursCountStartYmd(
  authorizationStartYmd: string | null | undefined,
  floorYmd: string = AUTHORIZATION_BILLED_HOURS_FLOOR_YMD
): string {
  const start = (authorizationStartYmd ?? "").trim().slice(0, 10);
  if (!start) return floorYmd;
  return start > floorYmd ? start : floorYmd;
}

/** Half-hour display (4.5 / 20). */
export function formatAuthorizationHoursAmount(hours: number): string {
  const rounded = Math.round(Number(hours) * 2) / 2;
  if (!Number.isFinite(rounded)) return "0";
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** "Oct 16" from YYYY-MM-DD (UTC calendar parts; service_date is an ET calendar day). */
export function formatAuthorizationPeriodDateShort(ymd: string): string {
  const s = ymd.trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function formatAuthorizationPeriodRangeLabel(
  startYmd: string,
  endYmd: string | null | undefined
): string {
  const start = formatAuthorizationPeriodDateShort(startYmd);
  const end = (endYmd ?? "").trim().slice(0, 10);
  if (!end) return `${start} – open`;
  return `${start} – ${formatAuthorizationPeriodDateShort(end)}`;
}

/**
 * Profile line: "Authorization #12345 (Oct 16 – Dec 31): 4.5 of 20 authorized hours used (15.5 left)"
 */
export function formatAuthorizationHoursUsageLine(opts: {
  authorizationNumber: string | null | undefined;
  startDate: string;
  endDate: string | null | undefined;
  billedHours: number;
  authorizedHours: number;
}): string {
  const authNum = (opts.authorizationNumber ?? "").trim() || "—";
  const period = formatAuthorizationPeriodRangeLabel(opts.startDate, opts.endDate);
  const billed = formatAuthorizationHoursAmount(opts.billedHours);
  const authorized = formatAuthorizationHoursAmount(opts.authorizedHours);
  const remainingRaw =
    Math.round((Number(opts.authorizedHours) - Number(opts.billedHours)) * 2) / 2;
  const remainingPhrase =
    remainingRaw >= 0
      ? `${formatAuthorizationHoursAmount(remainingRaw)} left`
      : `${formatAuthorizationHoursAmount(Math.abs(remainingRaw))} over`;
  return `Authorization #${authNum} (${period}): ${billed} of ${authorized} authorized hours used (${remainingPhrase})`;
}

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