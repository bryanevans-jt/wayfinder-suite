/**
 * Ended Authorizations (RAM-38) — pure filters, role gates, billed-hours windows,
 * and Total Hours Served helpers.
 */

import { isIndividualJobPlacementServiceName } from "@wayfinder/branding";
import {
  AUTHORIZATION_BILLED_HOURS_FLOOR_YMD,
  authorizationBilledHoursCountStartYmd,
} from "./authorization-billed-hours";
import {
  minutesCountedTowardBillableHours,
  parseServiceActivityTypeEmbed,
  type ClientBillableEntry,
} from "./client-billable";
import {
  isAccountantRole,
  isAdminTierRole,
  isOperationsSpecialistRole,
  isSuperAdminRole,
  isVocationalDirectorRole,
  normalizeRole,
} from "./roles";
import { addDaysIso } from "./staff-pto-shared";

export const ENDED_AUTHORIZATIONS_EXPIRING_SOON_DAYS = 10;
export const NOVEMBER_2026_MONTH_KEY = "2026-11";

/**
 * Total Hours Served counts service_date on or after this day (inclusive).
 * Independent of the authorization billed-hours Dec 1 floor.
 */
export const ENDED_AUTHORIZATIONS_TOTAL_HOURS_SERVED_FLOOR_YMD = "2026-10-01";

export type EndedAuthorizationTab = "ended" | "expiring";

export type EndedAuthorizationCandidate = {
  id: string;
  clientId: string;
  startDate: string;
  endDate: string | null;
  createdAt?: string | null;
  serviceId?: string | null;
};

/**
 * View page + PDF: Super Admin, Admin, Ops, Accounts, and vocational director
 * (read-only). Transition director is intentionally excluded.
 */
export function canViewEndedAuthorizationsPage(role: string | null | undefined): boolean {
  return (
    isAdminTierRole(role) || isAccountantRole(role) || isVocationalDirectorRole(role)
  );
}

/** Activate new authorization from the page: Super Admin, Admin, Ops, Accounts. Directors view-only. */
export function canActivateEndedAuthorization(role: string | null | undefined): boolean {
  return isAdminTierRole(role) || isAccountantRole(role);
}

/**
 * Hide/unhide + Show hidden: Super Admin, Admin, Ops, and vocational director.
 * Does not include Mark requested / Clear (see canManageEndedAuthorizationMeta).
 */
export function canHideEndedAuthorization(role: string | null | undefined): boolean {
  return isAdminTierRole(role) || isVocationalDirectorRole(role);
}

/** Renewal Mark requested / Clear: Super Admin, Admin, Ops only (not directors). */
export function canManageEndedAuthorizationMeta(role: string | null | undefined): boolean {
  const r = normalizeRole(role);
  return isSuperAdminRole(r) || r === "admin" || isOperationsSpecialistRole(r);
}

/**
 * Whether `includeHidden=1` is honored. Hide managers (including vocational
 * director) may see hidden rows; everyone else is treated as includeHidden=0
 * (param ignored silently).
 */
export function endedAuthorizationsIncludeHiddenAllowed(
  role: string | null | undefined,
  includeHiddenParam: string | null | undefined
): boolean {
  return includeHiddenParam === "1" && canHideEndedAuthorization(role);
}

export function hasAuthorizationEndDate(endDate: string | null | undefined): boolean {
  return Boolean((endDate ?? "").trim().slice(0, 10));
}

export function isAuthorizationActiveOnDay(
  endDate: string | null | undefined,
  todayYmd: string
): boolean {
  const end = (endDate ?? "").trim().slice(0, 10);
  if (!end) return true; // open-ended = active
  return end >= todayYmd.slice(0, 10);
}

/** Ended: has end_date and end_date < today (ET). */
export function isEndedAuthorization(
  endDate: string | null | undefined,
  todayYmd: string
): boolean {
  const end = (endDate ?? "").trim().slice(0, 10);
  if (!end) return false;
  return end < todayYmd.slice(0, 10);
}

/** Expiring soon: today <= end_date <= today + N days (ET). Ignores blank end_date. */
export function isExpiringSoonAuthorization(
  endDate: string | null | undefined,
  todayYmd: string,
  withinDays: number = ENDED_AUTHORIZATIONS_EXPIRING_SOON_DAYS
): boolean {
  const end = (endDate ?? "").trim().slice(0, 10);
  if (!end) return false;
  const today = todayYmd.slice(0, 10);
  const last = addDaysIso(today, withinDays);
  return end >= today && end <= last;
}

function compareAuthRecency(
  a: Pick<EndedAuthorizationCandidate, "endDate" | "startDate" | "createdAt" | "id">,
  b: Pick<EndedAuthorizationCandidate, "endDate" | "startDate" | "createdAt" | "id">
): number {
  const aEnd = (a.endDate ?? "").slice(0, 10);
  const bEnd = (b.endDate ?? "").slice(0, 10);
  if (aEnd !== bEnd) return bEnd.localeCompare(aEnd);
  const aStart = (a.startDate ?? "").slice(0, 10);
  const bStart = (b.startDate ?? "").slice(0, 10);
  if (aStart !== bStart) return bStart.localeCompare(aStart);
  const aCreated = (a.createdAt ?? "").trim();
  const bCreated = (b.createdAt ?? "").trim();
  if (aCreated !== bCreated) return bCreated.localeCompare(aCreated);
  return b.id.localeCompare(a.id);
}

/** Compare by start → created_at → id (for active-vs-active "newer" checks). */
export function isNewerByStartOrCreated(
  other: EndedAuthorizationCandidate,
  candidate: EndedAuthorizationCandidate
): boolean {
  const oStart = (other.startDate ?? "").slice(0, 10);
  const cStart = (candidate.startDate ?? "").slice(0, 10);
  if (oStart !== cStart) return oStart > cStart;
  const oCreated = (other.createdAt ?? "").trim();
  const cCreated = (candidate.createdAt ?? "").trim();
  if (oCreated !== cCreated) return oCreated > cCreated;
  return other.id > candidate.id;
}

/**
 * True when the client has another authorization that is currently active and
 * newer than `candidate` (any service).
 *
 * - If `candidate` already ended: any other active authorization excludes the client.
 * - If `candidate` is still active (expiring soon): only a strictly newer active
 *   authorization (by start / created_at) excludes.
 */
export function clientHasNewerActiveAuthorization(
  candidate: EndedAuthorizationCandidate,
  allForClient: readonly EndedAuthorizationCandidate[],
  todayYmd: string
): boolean {
  const candidateAlreadyEnded = isEndedAuthorization(candidate.endDate, todayYmd);
  for (const other of allForClient) {
    if (other.id === candidate.id) continue;
    if (other.clientId !== candidate.clientId) continue;
    if (!isAuthorizationActiveOnDay(other.endDate, todayYmd)) continue;
    if (candidateAlreadyEnded) return true;
    if (isNewerByStartOrCreated(other, candidate)) return true;
  }
  return false;
}

/** Pick the single most recent ended/expiring auth per client from candidates. */
export function pickMostRecentAuthorizationPerClient(
  candidates: readonly EndedAuthorizationCandidate[]
): EndedAuthorizationCandidate[] {
  const best = new Map<string, EndedAuthorizationCandidate>();
  for (const row of candidates) {
    const prev = best.get(row.clientId);
    if (!prev || compareAuthRecency(row, prev) < 0) {
      best.set(row.clientId, row);
    }
  }
  return [...best.values()];
}

export function filterEndedAuthorizationCandidates(
  allAuths: readonly EndedAuthorizationCandidate[],
  opts: {
    tab: EndedAuthorizationTab;
    todayYmd: string;
    withinDays?: number;
  }
): EndedAuthorizationCandidate[] {
  const today = opts.todayYmd.slice(0, 10);
  const withinDays = opts.withinDays ?? ENDED_AUTHORIZATIONS_EXPIRING_SOON_DAYS;

  const byClient = new Map<string, EndedAuthorizationCandidate[]>();
  for (const row of allAuths) {
    const list = byClient.get(row.clientId) ?? [];
    list.push(row);
    byClient.set(row.clientId, list);
  }

  const matched: EndedAuthorizationCandidate[] = [];
  for (const row of allAuths) {
    if (!hasAuthorizationEndDate(row.endDate)) continue;
    const ok =
      opts.tab === "ended"
        ? isEndedAuthorization(row.endDate, today)
        : isExpiringSoonAuthorization(row.endDate, today, withinDays);
    if (!ok) continue;
    const siblings = byClient.get(row.clientId) ?? [];
    if (clientHasNewerActiveAuthorization(row, siblings, today)) continue;
    matched.push(row);
  }

  return pickMostRecentAuthorizationPerClient(matched);
}

/**
 * Hide remains active only while the displayed ended auth is still the one that
 * was hidden. A newer ended authorization id auto-unhides the client.
 */
export function isEndedAuthorizationHideActive(opts: {
  hiddenAuthorizationId: string | null | undefined;
  currentAuthorizationId: string | null | undefined;
}): boolean {
  const hidden = (opts.hiddenAuthorizationId ?? "").trim();
  const current = (opts.currentAuthorizationId ?? "").trim();
  if (!hidden || !current) return false;
  return hidden === current;
}

/**
 * Billed-hours service_date window for an ended/expiring auth row.
 * - Ending in Nov 2026 → only Nov 2026 days.
 * - Ending Dec 1, 2026 or later → existing Dec 1+ floor through end_date.
 * - Ending before Nov 2026 → empty window (no pre-floor billed hours on this page).
 */
export function endedAuthorizationBilledHoursWindow(opts: {
  authorizationStartYmd: string | null | undefined;
  authorizationEndYmd: string | null | undefined;
}): { startYmd: string; endYmd: string } | null {
  const end = (opts.authorizationEndYmd ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;

  if (end.startsWith(NOVEMBER_2026_MONTH_KEY)) {
    return { startYmd: "2026-11-01", endYmd: "2026-11-30" };
  }

  if (end >= AUTHORIZATION_BILLED_HOURS_FLOOR_YMD) {
    return {
      startYmd: authorizationBilledHoursCountStartYmd(opts.authorizationStartYmd),
      endYmd: end,
    };
  }

  return null;
}

export function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const from = fromYmd.slice(0, 10);
  const to = toYmd.slice(0, 10);
  const a = Date.parse(`${from}T12:00:00.000Z`);
  const b = Date.parse(`${to}T12:00:00.000Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** Short service label for PDF / column context (IJP, WRT, SE, …). */
export function totalHoursServedServiceShortLabel(
  serviceName: string | null | undefined
): string {
  const raw = (serviceName ?? "").trim();
  if (!raw) return "Service";
  if (isIndividualJobPlacementServiceName(raw)) return "IJP";
  const lower = raw.toLowerCase();
  if (
    lower.includes("workplace readiness") ||
    lower.includes("job readiness") ||
    /\bwrt\b/.test(lower)
  ) {
    return "WRT";
  }
  if (lower.includes("traditional supported employment")) return "SE";
  if (lower.includes("customized supported employment")) return "CSE";
  if (lower.includes("job coaching")) return "Job Coaching";
  if (lower.includes("supported employment")) return "SE";
  // Strip trailing "(GA)" / state suffixes for a compact label.
  return raw.replace(/\s+\([A-Za-z]{2}\)\s*$/g, "").trim() || "Service";
}

/** PDF line label, e.g. "Total Hours in IJP". */
export function totalHoursServedPdfFieldLabel(
  serviceName: string | null | undefined
): string {
  return `Total Hours in ${totalHoursServedServiceShortLabel(serviceName)}`;
}

/**
 * Exact hours from minutes — no half-hour rounding.
 * Trims trailing zeros after up to four decimal places.
 */
export function formatExactHoursFromMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0";
  const hours = minutes / 60;
  if (Number.isInteger(hours)) return String(hours);
  const fixed = (Math.round(hours * 10_000) / 10_000).toFixed(4);
  return fixed.replace(/\.?0+$/, "") || "0";
}

export type TotalHoursServedClientLink = {
  priorClientId: string | null;
  participantId: string | null;
  currentServiceId: string | null;
};

/**
 * Client ids whose billable time counts for Total Hours Served on a row:
 * the row's client, plus earlier linked records (prior_client_id chain or same
 * participant_id) that share the row's service. Different-service links excluded.
 */
export function collectSameServiceClientIdsForTotalHours(opts: {
  rootClientId: string;
  serviceId: string | null | undefined;
  clientsById: ReadonlyMap<string, TotalHoursServedClientLink>;
  clientIdsByParticipantId: ReadonlyMap<string, readonly string[]>;
  depthCap?: number;
}): string[] {
  const root = opts.rootClientId.trim();
  if (!root) return [];
  const serviceId = (opts.serviceId ?? "").trim();
  const out = new Set<string>([root]);
  if (!serviceId) return [...out];

  const matchesService = (clientId: string): boolean => {
    const row = opts.clientsById.get(clientId);
    return (row?.currentServiceId ?? "").trim() === serviceId;
  };

  // prior_client_id chain (earlier enrollments).
  const rootLink = opts.clientsById.get(root);
  let prior = (rootLink?.priorClientId ?? "").trim();
  const seen = new Set<string>([root]);
  const cap = opts.depthCap ?? 8;
  for (let i = 0; i < cap && prior; i++) {
    if (seen.has(prior)) break;
    seen.add(prior);
    if (matchesService(prior)) out.add(prior);
    prior = (opts.clientsById.get(prior)?.priorClientId ?? "").trim();
  }

  // Same participant_id siblings for this service.
  const participantId = (rootLink?.participantId ?? "").trim();
  if (participantId) {
    for (const siblingId of opts.clientIdsByParticipantId.get(participantId) ?? []) {
      const id = siblingId.trim();
      if (!id || id === root) continue;
      if (matchesService(id)) out.add(id);
    }
  }

  return [...out];
}

/**
 * Sum billable minutes for Total Hours Served.
 * Excludes rejected; uses the client-billable helper (keeps GVRA monthly allowance).
 * Does not round to the half hour.
 */
export function sumTotalHoursServedMinutesFromEntries(
  entries: Array<
    ClientBillableEntry & {
      status?: string | null;
      service_date?: string | null;
      service_activity_types?:
        | { code?: string | null; counts_toward_client_billable?: boolean | null }
        | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
        | null;
    }
  >,
  opts?: {
    floorYmd?: string;
  }
): number {
  const floor =
    opts?.floorYmd ?? ENDED_AUTHORIZATIONS_TOTAL_HOURS_SERVED_FLOOR_YMD;
  let sum = 0;
  for (const entry of entries) {
    if ((entry.status ?? "").toLowerCase() === "rejected") continue;
    const serviceDate = (entry.service_date ?? "").trim().slice(0, 10);
    if (serviceDate && serviceDate < floor) continue;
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
    sum += minutesCountedTowardBillableHours(entry, activity);
  }
  return sum;
}
