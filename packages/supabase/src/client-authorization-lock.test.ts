import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ARCHIVED_CONTACT_LOG_BLOCKED_MESSAGE,
  COMPLETE_DISMISSED_CONTACT_LOG_DATE_MESSAGE,
  COMPLETE_DISMISSED_NO_END_DATE_MESSAGE,
  COMPLETE_DISMISSED_UNASSIGNED_MESSAGE,
  authorizationPeriodCoversDate,
  authorizationPeriodDateBounds,
  buildCompleteDismissedContactLogClientProps,
  buildContactLogLockClientProps,
  contactLogSaveBlockedForRole,
  contactLogServiceDateAllowedForCompleteDismissed,
  datedAuthorizationPeriodsOnly,
  defaultServiceDateWithinDatedPeriods,
  evaluateClientContactLogLock,
  evaluateCompleteDismissedContactLogEligibility,
  pickLatestAuthorizationByStartDate,
  serviceDateAllowedByAuthorizationPeriods,
  toAuthorizationDateRanges,
} from "./client-authorization-lock";

describe("evaluateClientContactLogLock", () => {
  const service = "Individual Job Placement (GA)";

  it("does not lock when no authorization has an end date", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [{ startDate: "2026-01-01", endDate: null }],
      serviceName: service,
      todayYmd: "2026-12-01",
    });
    assert.equal(lock.locked, false);
  });

  it("locks when latest ended and nothing covers today or starts in the future", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [{ startDate: "2026-01-01", endDate: "2026-06-30" }],
      serviceName: service,
      todayYmd: "2026-12-01",
    });
    assert.equal(lock.locked, true);
  });

  it("does not lock when a future authorization exists", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [
        { startDate: "2026-01-01", endDate: "2026-06-30" },
        { startDate: "2027-01-01", endDate: "2027-12-31" },
      ],
      serviceName: service,
      todayYmd: "2026-12-01",
    });
    assert.equal(lock.locked, false);
  });

  it("does not lock when an authorization still covers today", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [
        { startDate: "2026-01-01", endDate: "2026-06-30" },
        { startDate: "2026-06-01", endDate: "2027-01-31" },
      ],
      serviceName: service,
      todayYmd: "2026-12-01",
    });
    assert.equal(lock.locked, false);
  });

  it("allows catch-up dates within an ended period", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [{ startDate: "2026-01-01", endDate: "2026-06-30" }],
      serviceName: service,
      todayYmd: "2026-12-01",
    });
    assert.equal(lock.allowsServiceDate("2026-03-15"), true);
    assert.equal(lock.allowsServiceDate("2026-07-01"), false);
  });

  it("locks any service when the latest end date has passed (including TSE)", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [{ startDate: "2026-01-01", endDate: "2026-06-30" }],
      serviceName: "Traditional Supported Employment (GA)",
      todayYmd: "2026-12-01",
    });
    assert.equal(lock.locked, true);
  });

  it("does not lock when end dates are blank (open-ended) for any service", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [{ startDate: "2026-01-01", endDate: null }],
      serviceName: "Traditional Supported Employment",
      todayYmd: "2026-12-01",
    });
    assert.equal(lock.locked, false);
  });
});

describe("contactLogSaveBlockedForRole", () => {
  const endedLock = evaluateClientContactLogLock({
    authorizations: [{ startDate: "2026-01-01", endDate: "2026-06-30" }],
    serviceName: "Job Coaching",
    todayYmd: "2026-12-01",
  });

  it("blocks field specialists but allows supervisor bypass", () => {
    assert.equal(
      contactLogSaveBlockedForRole({ role: "es", lock: endedLock, serviceDateYmd: "2026-12-05" })
        .blocked,
      true
    );
    assert.equal(
      contactLogSaveBlockedForRole({ role: "supervisor", lock: endedLock, serviceDateYmd: "2026-12-05" })
        .blocked,
      false
    );
    assert.equal(
      contactLogSaveBlockedForRole({ role: "admin", lock: endedLock, serviceDateYmd: "2026-12-05" })
        .blocked,
      false
    );
  });

  it("applies the same authorization pause to vocational directors as field specialists", () => {
    assert.equal(
      contactLogSaveBlockedForRole({
        role: "vocational_director",
        lock: endedLock,
        serviceDateYmd: "2026-12-05",
      }).blocked,
      true
    );
    assert.equal(
      contactLogSaveBlockedForRole({
        role: "vocational_director",
        lock: endedLock,
        serviceDateYmd: "2026-04-10",
      }).blocked,
      false
    );
  });

  it("allows catch-up inside authorization period for field specialists", () => {
    assert.equal(
      contactLogSaveBlockedForRole({ role: "es", lock: endedLock, serviceDateYmd: "2026-04-10" })
        .blocked,
      false
    );
  });
});

describe("pickLatestAuthorizationByStartDate", () => {
  it("picks the row with the greatest start_date", () => {
    const latest = pickLatestAuthorizationByStartDate([
      { startDate: "2025-01-01", endDate: "2025-12-31" },
      { startDate: "2026-06-01", endDate: "2026-12-31" },
    ]);
    assert.equal(latest?.startDate, "2026-06-01");
  });
});

describe("authorizationPeriodCoversDate", () => {
  it("is inclusive on start and end", () => {
    const p = { startDate: "2026-01-01", endDate: "2026-01-31" };
    assert.equal(authorizationPeriodCoversDate(p, "2026-01-01"), true);
    assert.equal(authorizationPeriodCoversDate(p, "2026-01-31"), true);
    assert.equal(authorizationPeriodCoversDate(p, "2026-02-01"), false);
  });
});

describe("serializable contact-log lock client props", () => {
  const authorizations = [{ startDate: "2026-01-01", endDate: "2026-06-30" }];
  const endedLock = evaluateClientContactLogLock({
    authorizations,
    serviceName: "Individual Job Placement",
    todayYmd: "2026-12-01",
  });

  it("builds JSON-serializable props for field specialists (no functions)", () => {
    const props = buildContactLogLockClientProps({
      role: "es",
      lock: endedLock,
      authorizations,
    });
    assert.ok(props);
    assert.equal(props!.locked, true);
    assert.ok(props!.message);
    assert.deepEqual(props!.periods, [{ start: "2026-01-01", end: "2026-06-30" }]);
    const roundTrip = JSON.parse(JSON.stringify(props)) as typeof props;
    assert.deepEqual(roundTrip, props);
    assert.equal(typeof (props as { allowsServiceDate?: unknown }).allowsServiceDate, "undefined");
  });

  it("returns null for supervisors / admin tier (no lock UI props needed)", () => {
    assert.equal(
      buildContactLogLockClientProps({
        role: "supervisor",
        lock: endedLock,
        authorizations,
      }),
      null
    );
    assert.equal(
      buildContactLogLockClientProps({
        role: "operations_specialist",
        lock: endedLock,
        authorizations,
      }),
      null
    );
  });

  it("checks catch-up dates from serializable ranges", () => {
    const periods = toAuthorizationDateRanges(authorizations);
    assert.equal(serviceDateAllowedByAuthorizationPeriods(periods, "2026-04-15"), true);
    assert.equal(serviceDateAllowedByAuthorizationPeriods(periods, "2026-07-01"), false);
    assert.equal(serviceDateAllowedByAuthorizationPeriods([], "2026-04-15"), false);
  });
});

describe("evaluateCompleteDismissedContactLogEligibility", () => {
  const now = Date.parse("2026-12-15T15:00:00.000Z");
  const pendingArchiveAt = "2026-12-16T12:00:00.000Z";
  const archivedAt = "2026-12-14T12:00:00.000Z";
  const datedAuth = [{ startDate: "2026-01-01", endDate: "2026-06-30" }];
  const openEndedAuth = [{ startDate: "2026-01-01", endDate: null }];

  it("does not apply to open (non-archived) clients", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt: null,
      stageTitle: "Complete",
      isAssigned: true,
      authorizations: datedAuth,
      nowMs: now,
    });
    assert.equal(eligibility.archiveLocksCasework, false);
    assert.equal(eligibility.canAddContactLogs, false);
  });

  it("allows assigned specialists on Complete clients in the closing period", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt: pendingArchiveAt,
      stageTitle: "Complete",
      isAssigned: true,
      authorizations: datedAuth,
      nowMs: now,
    });
    assert.equal(eligibility.canAddContactLogs, true);
    assert.equal(eligibility.datedPeriods.length, 1);
  });

  it("allows assigned specialists on Dismissed clients after archive takes effect", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt,
      stageTitle: "Dismissed",
      isAssigned: true,
      authorizations: datedAuth,
      nowMs: now,
    });
    assert.equal(eligibility.canAddContactLogs, true);
  });

  it("blocks Closed / other archived stages even with dated authorizations", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt,
      stageTitle: "Closed",
      isAssigned: true,
      authorizations: datedAuth,
      nowMs: now,
    });
    assert.equal(eligibility.canAddContactLogs, false);
    assert.equal(eligibility.blockedReason, ARCHIVED_CONTACT_LOG_BLOCKED_MESSAGE);
  });

  it("blocks when the specialist is not currently assigned", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt,
      stageTitle: "Complete",
      isAssigned: false,
      authorizations: datedAuth,
      nowMs: now,
    });
    assert.equal(eligibility.canAddContactLogs, false);
    assert.equal(eligibility.blockedReason, COMPLETE_DISMISSED_UNASSIGNED_MESSAGE);
  });

  it("blocks Complete/Dismissed clients whose only authorizations have no end date", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt,
      stageTitle: "Complete",
      isAssigned: true,
      authorizations: openEndedAuth,
      nowMs: now,
    });
    assert.equal(eligibility.canAddContactLogs, false);
    assert.equal(eligibility.blockedReason, COMPLETE_DISMISSED_NO_END_DATE_MESSAGE);
    assert.equal(eligibility.datedPeriods.length, 0);
  });

  it("keeps only dated periods when open-ended and dated authorizations both exist", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt,
      stageTitle: "Dismissed",
      isAssigned: true,
      authorizations: [...openEndedAuth, ...datedAuth],
      nowMs: now,
    });
    assert.equal(eligibility.canAddContactLogs, true);
    assert.deepEqual(eligibility.datedPeriods, datedAuth);
  });
});

describe("contactLogServiceDateAllowedForCompleteDismissed", () => {
  const now = Date.parse("2026-12-15T15:00:00.000Z");
  const archivedAt = "2026-12-14T12:00:00.000Z";
  const datedAuth = [{ startDate: "2026-01-01", endDate: "2026-06-30" }];

  it("allows dates inside the authorization and rejects dates outside", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt,
      stageTitle: "Complete",
      isAssigned: true,
      authorizations: datedAuth,
      nowMs: now,
    });
    assert.equal(
      contactLogServiceDateAllowedForCompleteDismissed({
        eligibility,
        serviceDateYmd: "2026-03-15",
      }).allowed,
      true
    );
    assert.equal(
      contactLogServiceDateAllowedForCompleteDismissed({
        eligibility,
        serviceDateYmd: "2026-01-01",
      }).allowed,
      true
    );
    assert.equal(
      contactLogServiceDateAllowedForCompleteDismissed({
        eligibility,
        serviceDateYmd: "2026-06-30",
      }).allowed,
      true
    );
    const outside = contactLogServiceDateAllowedForCompleteDismissed({
      eligibility,
      serviceDateYmd: "2026-07-01",
    });
    assert.equal(outside.allowed, false);
    assert.equal(outside.message, COMPLETE_DISMISSED_CONTACT_LOG_DATE_MESSAGE);
  });

  it("rejects saves for unassigned specialists even with an in-range date", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt,
      stageTitle: "Dismissed",
      isAssigned: false,
      authorizations: datedAuth,
      nowMs: now,
    });
    const result = contactLogServiceDateAllowedForCompleteDismissed({
      eligibility,
      serviceDateYmd: "2026-03-15",
    });
    assert.equal(result.allowed, false);
    assert.equal(result.message, COMPLETE_DISMISSED_UNASSIGNED_MESSAGE);
  });

  it("passes through for open clients so existing rules apply", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt: null,
      stageTitle: "Active",
      isAssigned: true,
      authorizations: datedAuth,
      nowMs: now,
    });
    assert.equal(
      contactLogServiceDateAllowedForCompleteDismissed({
        eligibility,
        serviceDateYmd: "2026-12-20",
      }).allowed,
      true
    );
  });
});

describe("dated authorization helpers for Complete/Dismissed catch-up", () => {
  it("filters open-ended periods out of dated-only lists", () => {
    assert.deepEqual(
      datedAuthorizationPeriodsOnly([
        { startDate: "2026-01-01", endDate: null },
        { startDate: "2026-02-01", endDate: "2026-02-28" },
      ]),
      [{ startDate: "2026-02-01", endDate: "2026-02-28" }]
    );
  });

  it("builds date bounds and default service dates from dated periods", () => {
    const periods = toAuthorizationDateRanges([
      { startDate: "2026-01-01", endDate: "2026-03-31" },
      { startDate: "2026-06-01", endDate: "2026-06-30" },
    ]);
    assert.deepEqual(authorizationPeriodDateBounds(periods), {
      min: "2026-01-01",
      max: "2026-06-30",
    });
    assert.equal(defaultServiceDateWithinDatedPeriods(periods, "2026-06-15"), "2026-06-15");
    assert.equal(defaultServiceDateWithinDatedPeriods(periods, "2026-12-01"), "2026-06-30");
  });

  it("builds serializable archive catch-up lock props", () => {
    const eligibility = evaluateCompleteDismissedContactLogEligibility({
      archivedAt: "2026-12-14T12:00:00.000Z",
      stageTitle: "Complete",
      isAssigned: true,
      authorizations: [{ startDate: "2026-01-01", endDate: "2026-06-30" }],
      nowMs: Date.parse("2026-12-15T15:00:00.000Z"),
    });
    const props = buildCompleteDismissedContactLogClientProps(eligibility);
    assert.ok(props);
    assert.equal(props!.archiveCatchUp, true);
    assert.equal(props!.locked, true);
    assert.equal(props!.dateMin, "2026-01-01");
    assert.equal(props!.dateMax, "2026-06-30");
    const roundTrip = JSON.parse(JSON.stringify(props));
    assert.deepEqual(roundTrip, props);
  });
});