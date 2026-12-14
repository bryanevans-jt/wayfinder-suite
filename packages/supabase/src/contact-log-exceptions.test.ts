import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  contactLogSaveBlockedForRole,
  evaluateClientContactLogLock,
  buildContactLogLockClientProps,
} from "./client-authorization-lock";
import {
  authorizationCoversToday,
  findBillableEntriesNotCoveredByAuthorizations,
  isContactLogExceptionEffectivelyActive,
  roleMayManageContactLogExceptions,
} from "./contact-log-exceptions";

describe("roleMayManageContactLogExceptions", () => {
  it("allows admin tier only", () => {
    assert.equal(roleMayManageContactLogExceptions("super_admin"), true);
    assert.equal(roleMayManageContactLogExceptions("admin"), true);
    assert.equal(roleMayManageContactLogExceptions("operations_specialist"), true);
    assert.equal(roleMayManageContactLogExceptions("es"), false);
    assert.equal(roleMayManageContactLogExceptions("supervisor"), false);
    assert.equal(roleMayManageContactLogExceptions("accountant"), false);
  });
});

describe("isContactLogExceptionEffectivelyActive", () => {
  it("is inactive when revoked or when auth covers today", () => {
    assert.equal(
      isContactLogExceptionEffectivelyActive({
        revokedAt: null,
        authorizationCoversToday: false,
      }),
      true
    );
    assert.equal(
      isContactLogExceptionEffectivelyActive({
        revokedAt: "2026-12-01T00:00:00Z",
        authorizationCoversToday: false,
      }),
      false
    );
    assert.equal(
      isContactLogExceptionEffectivelyActive({
        revokedAt: null,
        authorizationCoversToday: true,
      }),
      false
    );
  });
});

describe("contact log exception lock bypass", () => {
  const endedAuths = [{ startDate: "2026-01-01", endDate: "2026-11-30" }];

  it("blocks field specialist without exception after auth ended", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: endedAuths,
      serviceName: "Job Coaching",
      todayYmd: "2026-12-14",
    });
    assert.equal(lock.locked, true);
    const blocked = contactLogSaveBlockedForRole({
      role: "es",
      lock,
      serviceDateYmd: "2026-12-14",
      exceptionActive: false,
    });
    assert.equal(blocked.blocked, true);
  });

  it("allows the granted specialist with exceptionActive while others stay locked", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: endedAuths,
      serviceName: "Job Coaching",
      todayYmd: "2026-12-14",
    });
    assert.equal(
      contactLogSaveBlockedForRole({
        role: "es",
        lock,
        serviceDateYmd: "2026-12-14",
        exceptionActive: true,
      }).blocked,
      false
    );
    assert.equal(
      contactLogSaveBlockedForRole({
        role: "es",
        lock,
        serviceDateYmd: "2026-12-14",
        exceptionActive: false,
      }).blocked,
      true
    );
  });

  it("auto-expires when a new authorization covers today", () => {
    const periods = [
      { startDate: "2026-01-01", endDate: "2026-11-30" },
      { startDate: "2026-12-01", endDate: "2027-06-30" },
    ];
    assert.equal(authorizationCoversToday(periods, "2026-12-14"), true);
    assert.equal(
      isContactLogExceptionEffectivelyActive({
        revokedAt: null,
        authorizationCoversToday: authorizationCoversToday(periods, "2026-12-14"),
      }),
      false
    );
    const lock = evaluateClientContactLogLock({
      authorizations: periods,
      serviceName: "Job Coaching",
      todayYmd: "2026-12-14",
    });
    assert.equal(lock.locked, false);
  });

  it("exposes exceptionActive on client lock props when granted", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: endedAuths,
      serviceName: "Job Coaching",
      todayYmd: "2026-12-14",
    });
    const props = buildContactLogLockClientProps({
      role: "es",
      lock,
      authorizations: endedAuths,
      exceptionActive: true,
    });
    assert.ok(props);
    assert.equal(props?.locked, false);
    assert.equal(props?.exceptionActive, true);
  });
});

describe("findBillableEntriesNotCoveredByAuthorizations", () => {
  it("attributes by service date within auth ranges and flags uncovered entries", () => {
    const authorizations = [{ startDate: "2026-12-01", endDate: "2026-12-31" }];
    const uncovered = findBillableEntriesNotCoveredByAuthorizations({
      authorizations,
      entries: [
        { id: "e1", service_date: "2026-12-10", duration_minutes: 60, status: "approved" },
        { id: "e2", service_date: "2026-11-20", duration_minutes: 30, status: "approved" },
        { id: "e3", service_date: "2027-01-05", duration_minutes: 45, status: "approved" },
        { id: "e4", service_date: "2026-12-15", duration_minutes: 30, status: "rejected" },
      ],
    });
    // e2 is before floor (2026-12-01) so ignored; e3 is after auth end → uncovered
    assert.deepEqual(
      uncovered.map((u) => u.entryId),
      ["e3"]
    );
  });
});
