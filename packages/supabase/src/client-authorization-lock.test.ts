import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  authorizationPeriodCoversDate,
  contactLogSaveBlockedForRole,
  evaluateClientContactLogLock,
  pickLatestAuthorizationByStartDate,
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

  it("ignores unrelated services", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [{ startDate: "2026-01-01", endDate: "2026-06-30" }],
      serviceName: "Traditional Supported Employment (GA)",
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