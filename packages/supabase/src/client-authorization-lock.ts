/**
 * Contact-log lock when the latest dated authorization has ended and no period covers today.
 * America/New_York calendar dates (YYYY-MM-DD). Pure helpers for server + tests.
 */

import {
  clientArchiveLocksCasework,
  isCompleteOrDismissedStageTitle,
} from "./client-archive";
import {
  isFieldSpecialistRole,
  isSupervisorRole,
  isAdminTierRole,
  isVocationalDirectorRole,
} from "./roles";

export type ClientAuthorizationPeriod = {
  startDate: string;
  endDate: string | null;
};

export function normalizeAuthYmd(value: string | null | undefined): string | null {
  const s = (value ?? "").trim().slice(0, 10);
  return s || null;
}

/** Latest authorization by start_date, then stable tie-break on end_date desc. */
export function pickLatestAuthorizationByStartDate(
  authorizations: ClientAuthorizationPeriod[]
): ClientAuthorizationPeriod | null {
  if (authorizations.length === 0) return null;
  const sorted = [...authorizations].sort((a, b) => {
    const startCmp = (a.startDate ?? "").localeCompare(b.startDate ?? "");
    if (startCmp !== 0) return -startCmp;
    const endA = a.endDate ?? "9999-12-31";
    const endB = b.endDate ?? "9999-12-31";
    return endB.localeCompare(endA);
  });
  return sorted[0] ?? null;
}

export function authorizationPeriodCoversDate(
  period: ClientAuthorizationPeriod,
  dateYmd: string
): boolean {
  const start = normalizeAuthYmd(period.startDate);
  const end = normalizeAuthYmd(period.endDate);
  const day = normalizeAuthYmd(dateYmd);
  if (!start || !day) return false;
  if (day < start) return false;
  if (end && day > end) return false;
  return true;
}

/** Serializable authorization window for RSC → client props (ISO YYYY-MM-DD). */
export type AuthorizationDateRange = {
  start: string;
  end: string | null;
};

/** Serializable lock state safe to pass from Server Components into client components. */
export type ContactLogLockClientProps = {
  locked: boolean;
  message: string | null;
  periods: AuthorizationDateRange[];
  /** Active admin exception — form stays unlocked with a note. */
  exceptionActive?: boolean;
  /**
   * Complete/Dismissed archive catch-up: form stays writable with date limits.
   * Distinct from authorization-ended catch-up and from admin exceptions.
   */
  archiveCatchUp?: boolean;
  /** Inclusive HTML date min for dated authorization periods. */
  dateMin?: string | null;
  /** Inclusive HTML date max for dated authorization periods. */
  dateMax?: string | null;
};

export function toAuthorizationDateRanges(
  authorizations: ClientAuthorizationPeriod[]
): AuthorizationDateRange[] {
  return authorizations
    .map((p) => {
      const start = normalizeAuthYmd(p.startDate);
      if (!start) return null;
      return {
        start,
        end: normalizeAuthYmd(p.endDate),
      };
    })
    .filter((p): p is AuthorizationDateRange => p != null);
}

export function serviceDateAllowedByAuthorizationPeriods(
  periods: AuthorizationDateRange[] | null | undefined,
  dateYmd: string
): boolean {
  if (!periods?.length) return false;
  return periods.some((p) =>
    authorizationPeriodCoversDate(
      { startDate: p.start, endDate: p.end },
      dateYmd
    )
  );
}

export function buildContactLogLockClientProps(opts: {
  role: string | null | undefined;
  lock: ClientContactLogLockEvaluation;
  authorizations: ClientAuthorizationPeriod[];
  /** When true, field specialists stay unlocked under an approved exception. */
  exceptionActive?: boolean;
}): ContactLogLockClientProps | null {
  if (opts.exceptionActive && fieldSpecialistContactLogLocked(opts.role, opts.lock)) {
    return {
      locked: false,
      message: null,
      periods: toAuthorizationDateRanges(opts.authorizations),
      exceptionActive: true,
    };
  }
  if (!fieldSpecialistContactLogLocked(opts.role, opts.lock)) {
    return null;
  }
  return {
    locked: true,
    message: opts.lock.reason,
    periods: toAuthorizationDateRanges(opts.authorizations),
  };
}

export function hasOpenEndedAuthorization(authorizations: ClientAuthorizationPeriod[]): boolean {
  return authorizations.some((a) => !normalizeAuthYmd(a.endDate));
}

export function authorizationStartsOnOrAfter(
  period: ClientAuthorizationPeriod,
  dateYmd: string
): boolean {
  const start = normalizeAuthYmd(period.startDate);
  const day = normalizeAuthYmd(dateYmd);
  if (!start || !day) return false;
  return start > day;
}

export type ClientContactLogLockEvaluation = {
  locked: boolean;
  /** Field specialists may still log when the service/contact date falls in a past period. */
  allowsServiceDate: (dateYmd: string) => boolean;
  reason: string | null;
};

/**
 * Lock when at least one authorization has an end date, the latest (by start_date)
 * ended before today, and no period covers today or starts in the future.
 * Blank / open-ended authorizations never lock (any service).
 */
export function evaluateClientContactLogLock(input: {
  authorizations: ClientAuthorizationPeriod[];
  serviceName: string | null | undefined;
  todayYmd: string;
}): ClientContactLogLockEvaluation {
  const today = normalizeAuthYmd(input.todayYmd) ?? "";
  const allowsServiceDate = (dateYmd: string) =>
    input.authorizations.some((p) => authorizationPeriodCoversDate(p, dateYmd));

  // serviceName kept for call-site compatibility; lock is data-driven by end dates.
  void input.serviceName;

  const dated = input.authorizations.filter((a) => normalizeAuthYmd(a.endDate));
  if (dated.length === 0) {
    return { locked: false, allowsServiceDate, reason: null };
  }

  const latest = pickLatestAuthorizationByStartDate(input.authorizations);
  const latestEnd = normalizeAuthYmd(latest?.endDate);
  if (!latest || !latestEnd || latestEnd >= today) {
    return { locked: false, allowsServiceDate, reason: null };
  }

  const coversToday = input.authorizations.some((p) =>
    authorizationPeriodCoversDate(p, today)
  );
  const hasFuture = input.authorizations.some((p) =>
    authorizationStartsOnOrAfter(p, today)
  );
  if (coversToday || hasFuture) {
    return { locked: false, allowsServiceDate, reason: null };
  }

  return {
    locked: true,
    allowsServiceDate,
    reason:
      "This client's authorization has ended and new contact logs are paused. Add a new authorization or log service on a date within a past authorization period.",
  };
}

export function fieldSpecialistContactLogLocked(
  role: string | null | undefined,
  lock: ClientContactLogLockEvaluation
): boolean {
  if (!lock.locked) return false;
  if (isAdminTierRole(role) || isSupervisorRole(role)) return false;
  // Vocational directors working assigned cases follow the same pause rules as field specialists.
  return isFieldSpecialistRole(role) || isVocationalDirectorRole(role);
}

export function contactLogSaveBlockedForRole(opts: {
  role: string | null | undefined;
  lock: ClientContactLogLockEvaluation;
  serviceDateYmd?: string | null;
  /** Admin-granted exception for this staff+client (still honors assignment elsewhere). */
  exceptionActive?: boolean;
}): { blocked: boolean; message: string | null } {
  if (opts.exceptionActive) {
    return { blocked: false, message: null };
  }
  if (!fieldSpecialistContactLogLocked(opts.role, opts.lock)) {
    return { blocked: false, message: null };
  }
  const serviceDate = normalizeAuthYmd(opts.serviceDateYmd);
  if (serviceDate && opts.lock.allowsServiceDate(serviceDate)) {
    return { blocked: false, message: null };
  }
  return {
    blocked: true,
    message:
      opts.lock.reason ??
      "Authorization ended — new contact logs are paused until a new authorization is added.",
  };
}

/** GVRA monthly allowance: skip clients whose authorization is ended under the same rule. */
export function clientAuthorizationEndedForAllowanceGrant(input: {
  authorizations: ClientAuthorizationPeriod[];
  serviceName: string | null | undefined;
  todayYmd: string;
}): boolean {
  return evaluateClientContactLogLock(input).locked;
}

/** Authorizations that have both a start date and an explicit end date. */
export function datedAuthorizationPeriodsOnly(
  authorizations: ClientAuthorizationPeriod[]
): ClientAuthorizationPeriod[] {
  return authorizations.filter(
    (a) => Boolean(normalizeAuthYmd(a.startDate)) && Boolean(normalizeAuthYmd(a.endDate))
  );
}

/** Earliest start / latest end among dated (start+end) authorization ranges. */
export function authorizationPeriodDateBounds(
  periods: AuthorizationDateRange[]
): { min: string | null; max: string | null } {
  let min: string | null = null;
  let max: string | null = null;
  for (const p of periods) {
    const start = normalizeAuthYmd(p.start);
    const end = normalizeAuthYmd(p.end);
    if (!start || !end) continue;
    if (!min || start < min) min = start;
    if (!max || end > max) max = end;
  }
  return { min, max };
}

/**
 * Prefer today when it falls in a dated period; otherwise the latest period end.
 * Used so Complete/Dismissed catch-up opens on a valid service date.
 */
export function defaultServiceDateWithinDatedPeriods(
  periods: AuthorizationDateRange[],
  todayYmd: string
): string {
  const today = normalizeAuthYmd(todayYmd) ?? todayYmd;
  if (serviceDateAllowedByAuthorizationPeriods(periods, today)) {
    return today;
  }
  const dated = periods
    .map((p) => ({
      start: normalizeAuthYmd(p.start),
      end: normalizeAuthYmd(p.end),
    }))
    .filter((p): p is { start: string; end: string } => Boolean(p.start && p.end))
    .sort((a, b) => b.end.localeCompare(a.end));
  return dated[0]?.end ?? today;
}

export const COMPLETE_DISMISSED_CONTACT_LOG_MESSAGE =
  "This client is Complete or Dismissed. You can still add contact logs for service dates inside an authorization that has both a start and end date.";

export const COMPLETE_DISMISSED_CONTACT_LOG_DATE_MESSAGE =
  "Service date must fall within an authorization period that has both a start and end date.";

export const COMPLETE_DISMISSED_NO_END_DATE_MESSAGE =
  "Contact logs stay locked because this client's authorization has no end date. Logs are only allowed for dates inside an authorization with both a start and end date.";

export const COMPLETE_DISMISSED_UNASSIGNED_MESSAGE =
  "Only the currently assigned team member can add contact logs for this client.";

export const ARCHIVED_CONTACT_LOG_BLOCKED_MESSAGE =
  "This client is archived. Contact logs cannot be added.";

export type CompleteDismissedContactLogEligibility = {
  archiveLocksCasework: boolean;
  isCompleteOrDismissed: boolean;
  isAssigned: boolean;
  datedPeriods: ClientAuthorizationPeriod[];
  /** Writable contact-log form despite archive casework lock (date still validated separately). */
  canAddContactLogs: boolean;
  blockedReason: string | null;
};

/**
 * Eligibility for assigned specialists to add contact logs on Complete/Dismissed
 * clients (pending or fully archived). Open clients are out of scope here
 * (`canAddContactLogs` is false; callers keep existing open-client rules).
 *
 * Assignment must come from es_client_assignments (caller passes `isAssigned`).
 * Only authorizations with both start and end dates qualify.
 */
export function evaluateCompleteDismissedContactLogEligibility(input: {
  archivedAt: string | null | undefined;
  stageTitle: string | null | undefined;
  isAssigned: boolean;
  authorizations: ClientAuthorizationPeriod[];
  nowMs?: number;
}): CompleteDismissedContactLogEligibility {
  const archiveLocks = clientArchiveLocksCasework(input.archivedAt, input.nowMs);
  const isCompleteOrDismissed = isCompleteOrDismissedStageTitle(input.stageTitle);
  const datedPeriods = datedAuthorizationPeriodsOnly(input.authorizations);

  if (!archiveLocks) {
    return {
      archiveLocksCasework: false,
      isCompleteOrDismissed,
      isAssigned: input.isAssigned,
      datedPeriods,
      canAddContactLogs: false,
      blockedReason: null,
    };
  }

  if (!isCompleteOrDismissed) {
    return {
      archiveLocksCasework: true,
      isCompleteOrDismissed: false,
      isAssigned: input.isAssigned,
      datedPeriods,
      canAddContactLogs: false,
      blockedReason: ARCHIVED_CONTACT_LOG_BLOCKED_MESSAGE,
    };
  }

  if (!input.isAssigned) {
    return {
      archiveLocksCasework: true,
      isCompleteOrDismissed: true,
      isAssigned: false,
      datedPeriods,
      canAddContactLogs: false,
      blockedReason: COMPLETE_DISMISSED_UNASSIGNED_MESSAGE,
    };
  }

  if (datedPeriods.length === 0) {
    return {
      archiveLocksCasework: true,
      isCompleteOrDismissed: true,
      isAssigned: true,
      datedPeriods,
      canAddContactLogs: false,
      blockedReason: COMPLETE_DISMISSED_NO_END_DATE_MESSAGE,
    };
  }

  return {
    archiveLocksCasework: true,
    isCompleteOrDismissed: true,
    isAssigned: true,
    datedPeriods,
    canAddContactLogs: true,
    blockedReason: null,
  };
}

/** Server/UI check that a service date falls in a dated Complete/Dismissed catch-up period. */
export function contactLogServiceDateAllowedForCompleteDismissed(input: {
  eligibility: CompleteDismissedContactLogEligibility;
  serviceDateYmd: string | null | undefined;
}): { allowed: boolean; message: string | null } {
  if (!input.eligibility.archiveLocksCasework) {
    return { allowed: true, message: null };
  }
  if (!input.eligibility.canAddContactLogs) {
    return {
      allowed: false,
      message:
        input.eligibility.blockedReason ?? ARCHIVED_CONTACT_LOG_BLOCKED_MESSAGE,
    };
  }
  const day = normalizeAuthYmd(input.serviceDateYmd);
  if (!day) {
    return { allowed: false, message: COMPLETE_DISMISSED_CONTACT_LOG_DATE_MESSAGE };
  }
  const inPeriod = input.eligibility.datedPeriods.some((p) =>
    authorizationPeriodCoversDate(p, day)
  );
  if (!inPeriod) {
    return { allowed: false, message: COMPLETE_DISMISSED_CONTACT_LOG_DATE_MESSAGE };
  }
  return { allowed: true, message: null };
}

/** Serializable lock props that force date-limited catch-up on Complete/Dismissed clients. */
export function buildCompleteDismissedContactLogClientProps(
  eligibility: CompleteDismissedContactLogEligibility
): ContactLogLockClientProps | null {
  if (!eligibility.canAddContactLogs) return null;
  const periods = toAuthorizationDateRanges(eligibility.datedPeriods);
  const bounds = authorizationPeriodDateBounds(periods);
  return {
    locked: true,
    message: COMPLETE_DISMISSED_CONTACT_LOG_MESSAGE,
    periods,
    archiveCatchUp: true,
    dateMin: bounds.min,
    dateMax: bounds.max,
  };
}