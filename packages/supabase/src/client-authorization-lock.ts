/**
 * Contact-log lock when the latest dated authorization has ended and no period covers today.
 * America/New_York calendar dates (YYYY-MM-DD). Pure helpers for server + tests.
 */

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