import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  authorizationMonthDayCoverage,
  clientCountsTowardKraExpected,
} from "./kra-authorization-month-overlap";

describe("authorizationMonthDayCoverage", () => {
  it("uses the real last day of 30-day and 31-day months", () => {
    const nov = authorizationMonthDayCoverage(
      [{ startDate: "2026-11-01", endDate: "2026-11-30" }],
      "2026-11"
    );
    assert.equal(nov.daysInMonth, 30);
    assert.equal(nov.coveredDays, 30);
    assert.equal(nov.ratio, 1);

    const dec = authorizationMonthDayCoverage(
      [{ startDate: "2026-12-01", endDate: "2026-12-31" }],
      "2026-12"
    );
    assert.equal(dec.daysInMonth, 31);
    assert.equal(dec.coveredDays, 31);
  });

  it("treats open-ended authorizations as covering through month end", () => {
    const mid = authorizationMonthDayCoverage(
      [{ startDate: "2026-11-16", endDate: null }],
      "2026-11"
    );
    // Nov 16–30 inclusive = 15 days of 30 → exactly 50%
    assert.equal(mid.coveredDays, 15);
    assert.equal(mid.ratio, 0.5);
    assert.equal(clientCountsTowardKraExpected([{ startDate: "2026-11-16", endDate: null }], "2026-11"), true);

    const short = authorizationMonthDayCoverage(
      [{ startDate: "2026-11-17", endDate: null }],
      "2026-11"
    );
    assert.equal(short.coveredDays, 14);
    assert.equal(
      clientCountsTowardKraExpected([{ startDate: "2026-11-17", endDate: null }], "2026-11"),
      false
    );
  });

  it("requires at least 50% coverage (15 of 30)", () => {
    assert.equal(
      clientCountsTowardKraExpected([{ startDate: "2026-11-01", endDate: "2026-11-15" }], "2026-11"),
      true
    );
    assert.equal(
      clientCountsTowardKraExpected([{ startDate: "2026-11-01", endDate: "2026-11-14" }], "2026-11"),
      false
    );
  });

  it("unions multiple periods without double-counting days", () => {
    const covered = authorizationMonthDayCoverage(
      [
        { startDate: "2026-11-01", endDate: "2026-11-10" },
        { startDate: "2026-11-05", endDate: "2026-11-20" },
      ],
      "2026-11"
    );
    assert.equal(covered.coveredDays, 20);
  });

  it("handles February leap and non-leap months", () => {
    const leap = authorizationMonthDayCoverage(
      [{ startDate: "2024-02-01", endDate: null }],
      "2024-02"
    );
    assert.equal(leap.daysInMonth, 29);
    assert.equal(leap.coveredDays, 29);

    const nonLeap = authorizationMonthDayCoverage(
      [{ startDate: "2025-02-15", endDate: null }],
      "2025-02"
    );
    assert.equal(nonLeap.daysInMonth, 28);
    assert.equal(nonLeap.coveredDays, 14);
    assert.equal(
      clientCountsTowardKraExpected([{ startDate: "2025-02-15", endDate: null }], "2025-02"),
      true
    );
  });

  it("returns zero coverage when periods are empty or outside the month", () => {
    assert.equal(authorizationMonthDayCoverage([], "2026-11").coveredDays, 0);
    assert.equal(
      clientCountsTowardKraExpected(
        [{ startDate: "2026-10-01", endDate: "2026-10-31" }],
        "2026-11"
      ),
      false
    );
  });
});
