/**
 * Authorization day-coverage for KRA / payroll Expected hours.
 * A client counts toward expected hours only when authorizations cover
 * at least 50% of the calendar days in the selected month.
 */

import { lastDayOfMonthYmd } from "./client-authorizations";

export type AuthPeriodForMonthCoverage = {
  startDate: string | null | undefined;
  /** Null / blank end_date = open-ended (covers through month end). */
  endDate?: string | null | undefined;
};

function ymdParts(ymd: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function daysInMonthFromKey(monthKey: string): number {
  const end = lastDayOfMonthYmd(monthKey);
  return Number(end.slice(8, 10));
}

function clampYmd(value: string, min: string, max: string): string {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function dayIndexInMonth(ymd: string, monthStart: string): number | null {
  if (!ymd.startsWith(monthStart.slice(0, 7))) return null;
  const parts = ymdParts(ymd);
  if (!parts) return null;
  return parts.d;
}

/**
 * Count distinct calendar days in `monthKey` covered by any authorization period.
 * Open-ended periods (no end date) extend through the real last day of the month.
 */
export function authorizationMonthDayCoverage(
  periods: readonly AuthPeriodForMonthCoverage[],
  monthKey: string
): { coveredDays: number; daysInMonth: number; ratio: number } {
  const monthStart = `${monthKey.trim().slice(0, 7)}-01`;
  const monthEnd = lastDayOfMonthYmd(monthKey);
  const daysInMonth = daysInMonthFromKey(monthKey);
  const covered = new Set<number>();

  for (const period of periods) {
    const start = (period.startDate ?? "").trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) continue;
    const rawEnd = (period.endDate ?? "").trim().slice(0, 10);
    const end = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? rawEnd : monthEnd;
    if (end < monthStart || start > monthEnd) continue;

    const from = clampYmd(start, monthStart, monthEnd);
    const to = clampYmd(end, monthStart, monthEnd);
    const fromDay = dayIndexInMonth(from, monthStart);
    const toDay = dayIndexInMonth(to, monthStart);
    if (fromDay == null || toDay == null) continue;
    for (let d = fromDay; d <= toDay; d++) {
      covered.add(d);
    }
  }

  const coveredDays = covered.size;
  return {
    coveredDays,
    daysInMonth,
    ratio: daysInMonth > 0 ? coveredDays / daysInMonth : 0,
  };
}

/** True when authorizations cover at least half the days in the month. */
export function clientCountsTowardKraExpected(
  periods: readonly AuthPeriodForMonthCoverage[],
  monthKey: string
): boolean {
  const { ratio } = authorizationMonthDayCoverage(periods, monthKey);
  return ratio >= 0.5;
}
