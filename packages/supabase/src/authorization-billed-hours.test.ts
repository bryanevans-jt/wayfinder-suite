import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTHORIZATION_BILLED_HOURS_FLOOR_YMD,
  authorizationBilledHoursCountStartYmd,
  formatAuthorizationHoursAmount,
  formatAuthorizationHoursUsageLine,
  formatAuthorizationPeriodRangeLabel,
} from "./authorization-billed-hours";

describe("authorizationBilledHoursCountStartYmd", () => {
  it("floors starts before Dec 1, 2026", () => {
    assert.equal(authorizationBilledHoursCountStartYmd("2026-10-16"), AUTHORIZATION_BILLED_HOURS_FLOOR_YMD);
    assert.equal(authorizationBilledHoursCountStartYmd("2025-01-01"), AUTHORIZATION_BILLED_HOURS_FLOOR_YMD);
  });

  it("keeps starts on or after the floor", () => {
    assert.equal(authorizationBilledHoursCountStartYmd("2026-12-01"), "2026-12-01");
    assert.equal(authorizationBilledHoursCountStartYmd("2026-12-15"), "2026-12-15");
  });

  it("uses the floor when start is blank", () => {
    assert.equal(authorizationBilledHoursCountStartYmd(null), AUTHORIZATION_BILLED_HOURS_FLOOR_YMD);
    assert.equal(authorizationBilledHoursCountStartYmd(""), AUTHORIZATION_BILLED_HOURS_FLOOR_YMD);
  });
});

describe("formatAuthorizationHoursUsageLine", () => {
  it("matches the profile banner example", () => {
    assert.equal(
      formatAuthorizationHoursUsageLine({
        authorizationNumber: "12345",
        startDate: "2026-10-16",
        endDate: "2026-12-31",
        billedHours: 4.5,
        authorizedHours: 20,
      }),
      "Authorization #12345 (Oct 16 – Dec 31): 4.5 of 20 authorized hours used (15.5 left)"
    );
  });

  it("shows over when billed exceeds authorized", () => {
    assert.match(
      formatAuthorizationHoursUsageLine({
        authorizationNumber: "A-1",
        startDate: "2026-12-01",
        endDate: null,
        billedHours: 22,
        authorizedHours: 20,
      }),
      /22 of 20 authorized hours used \(2 over\)/
    );
  });
});

describe("formatAuthorizationPeriodRangeLabel", () => {
  it("labels open ends", () => {
    assert.equal(formatAuthorizationPeriodRangeLabel("2026-12-01", null), "Dec 1 – open");
  });
});

describe("formatAuthorizationHoursAmount", () => {
  it("keeps half-hour precision", () => {
    assert.equal(formatAuthorizationHoursAmount(4.5), "4.5");
    assert.equal(formatAuthorizationHoursAmount(20), "20");
  });
});
