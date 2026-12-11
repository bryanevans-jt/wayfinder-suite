/**
 * Legacy Traditional Supported Employment (staff-internal) status.
 *
 * Policy window: 2027-01-01 through 2027-03-31 (90 days). On/after 2027-04-01
 * these clients are no longer Legacy (new-policy billing).
 *
 * Staff / admin UI may show a "Legacy" badge (never "hold"). Official documents,
 * PDFs, monthly reports, and Counselor View must continue to show only
 * "Traditional Supported Employment" — never "Legacy" or "hold".
 *
 * Dec 2026 preview: qualifying clients are phase "upcoming" so specialists can
 * prioritize before the window opens; KRA exclusion applies only while phase is
 * "active".
 */

import { isTraditionalSupportedEmploymentServiceName } from "@wayfinder/branding";

/** Inclusive start of the Legacy tagging window. */
export const LEGACY_TSE_WINDOW_START = "2027-01-01";
/** Inclusive last day of Legacy tagging (shifts to new-policy billing the next day). */
export const LEGACY_TSE_WINDOW_END = "2027-03-31";
/** First day Legacy no longer applies (new-policy billing). */
export const LEGACY_TSE_NEW_POLICY_START = "2027-04-01";

export type LegacyTraditionalSePhase = "none" | "upcoming" | "active" | "ended";

export type LegacyTraditionalSeAuthorizationInput = {
  /** Authorization period start (YYYY-MM-DD). */
  startDate?: string | null;
  /** Row created / issued timestamp or date. */
  createdAt?: string | null;
  /** Optional end; open-ended (null) does not disqualify Legacy. */
  endDate?: string | null;
};

export type LegacyTraditionalSeClientInput = {
  serviceName: string | null | undefined;
  /** clients.job_start_date — hired clients leave Legacy. */
  jobStartDate?: string | null;
  /** clients.referred_at — preferred enrollment / start signal. */
  referredAt?: string | null;
  /** clients.created_at — fallback enrollment signal. */
  clientCreatedAt?: string | null;
  authorizations?: readonly LegacyTraditionalSeAuthorizationInput[] | null;
};

export type LegacyTraditionalSeStatus = {
  phase: LegacyTraditionalSePhase;
  /**
   * True only during the active Legacy window (2027-01-01 … 2027-03-31).
   * Use for KRA denominator exclusion and billable-hour separation.
   */
  isLegacy: boolean;
  /**
   * True for upcoming (pre-2027 preview) or active. Use for staff badges,
   * caseload sort, and All / Billable / Legacy filters. Never for Counselor View.
   */
  showStaffBadge: boolean;
  /** Pre-policy TSE enrollment that is not hired and has no post-2027-01-01 auth. */
  qualifiesPrePolicy: boolean;
};

function ymdFromUnknown(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  const ymd = trimmed.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  return ymd;
}

function todayYmdUtc(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Earliest enrollment / start signal for "from before 2027-01-01":
 * referred_at, else client created_at, else earliest authorization start_date.
 */
export function legacyTraditionalSeEnrollmentYmd(
  input: Pick<
    LegacyTraditionalSeClientInput,
    "referredAt" | "clientCreatedAt" | "authorizations"
  >
): string | null {
  const referred = ymdFromUnknown(input.referredAt);
  if (referred) return referred;
  const created = ymdFromUnknown(input.clientCreatedAt);
  if (created) return created;
  let earliest: string | null = null;
  for (const auth of input.authorizations ?? []) {
    const start = ymdFromUnknown(auth.startDate);
    if (!start) continue;
    if (!earliest || start < earliest) earliest = start;
  }
  return earliest;
}

/**
 * GVRA issued a new authorization on/after 2027-01-01 when either start_date or
 * created_at/issued date is on/after that day.
 */
export function hasPostPolicyTraditionalSeAuthorization(
  authorizations: readonly LegacyTraditionalSeAuthorizationInput[] | null | undefined
): boolean {
  for (const auth of authorizations ?? []) {
    const start = ymdFromUnknown(auth.startDate);
    if (start && start >= LEGACY_TSE_WINDOW_START) return true;
    const created = ymdFromUnknown(auth.createdAt);
    if (created && created >= LEGACY_TSE_WINDOW_START) return true;
  }
  return false;
}

function phaseForAsOf(asOfYmd: string, qualifies: boolean): LegacyTraditionalSePhase {
  if (!qualifies) return "none";
  if (asOfYmd < LEGACY_TSE_WINDOW_START) return "upcoming";
  if (asOfYmd <= LEGACY_TSE_WINDOW_END) return "active";
  return "ended";
}

/**
 * Shared Legacy Traditional Supported Employment status for caseload, KRA, and badges.
 */
export function getLegacyTraditionalSeStatus(
  input: LegacyTraditionalSeClientInput,
  asOfDate?: string | Date | null
): LegacyTraditionalSeStatus {
  const asOfYmd =
    typeof asOfDate === "string"
      ? ymdFromUnknown(asOfDate) ?? todayYmdUtc()
      : asOfDate instanceof Date
        ? todayYmdUtc(asOfDate)
        : todayYmdUtc();

  if (!isTraditionalSupportedEmploymentServiceName(input.serviceName)) {
    return {
      phase: "none",
      isLegacy: false,
      showStaffBadge: false,
      qualifiesPrePolicy: false,
    };
  }

  if (ymdFromUnknown(input.jobStartDate)) {
    return {
      phase: "none",
      isLegacy: false,
      showStaffBadge: false,
      qualifiesPrePolicy: false,
    };
  }

  if (hasPostPolicyTraditionalSeAuthorization(input.authorizations)) {
    return {
      phase: "none",
      isLegacy: false,
      showStaffBadge: false,
      qualifiesPrePolicy: false,
    };
  }

  const enrollment = legacyTraditionalSeEnrollmentYmd(input);
  // Unknown enrollment: treat open TSE without post-policy auth as pre-policy
  // (covers current TSE clients with no set end_date and sparse historical rows).
  const qualifiesPrePolicy = !enrollment || enrollment < LEGACY_TSE_WINDOW_START;
  if (!qualifiesPrePolicy) {
    return {
      phase: "none",
      isLegacy: false,
      showStaffBadge: false,
      qualifiesPrePolicy: false,
    };
  }

  const phase = phaseForAsOf(asOfYmd, true);
  return {
    phase,
    isLegacy: phase === "active",
    showStaffBadge: phase === "upcoming" || phase === "active",
    qualifiesPrePolicy: true,
  };
}

/** Strict KRA / billable-denominator check (active window only). */
export function isLegacyTraditionalSeClient(
  input: LegacyTraditionalSeClientInput,
  asOfDate?: string | Date | null
): boolean {
  return getLegacyTraditionalSeStatus(input, asOfDate).isLegacy;
}

/** Staff/admin badge + filter (upcoming preview or active). Never for Counselor View. */
export function showLegacyTraditionalSeBadge(
  input: LegacyTraditionalSeClientInput,
  asOfDate?: string | Date | null
): boolean {
  return getLegacyTraditionalSeStatus(input, asOfDate).showStaffBadge;
}

export type CaseloadLegacyFilter = "all" | "billable" | "legacy";

/** Quick filter: All (default) / Billable (non-Legacy) / Legacy. */
export function matchesCaseloadLegacyFilter(
  filter: CaseloadLegacyFilter,
  showStaffBadge: boolean
): boolean {
  if (filter === "all") return true;
  if (filter === "legacy") return showStaffBadge;
  return !showStaffBadge;
}

/**
 * Default caseload priority: new-policy / billable clients before Legacy TSE,
 * then caller-supplied secondary compare (e.g. triage, name).
 */
export function compareCaseloadLegacyPriority(
  aShowLegacyBadge: boolean,
  bShowLegacyBadge: boolean
): number {
  if (aShowLegacyBadge === bShowLegacyBadge) return 0;
  return aShowLegacyBadge ? 1 : -1;
}
