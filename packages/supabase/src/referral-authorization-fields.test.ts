import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTHORIZED_HOURS_SERVICE_NAMES,
  canAddClientAuthorization,
  canEditClientAuthorizedHoursFields,
  canEditReferralAuthorizationFields,
  canViewClientAuthorizedHoursFields,
  parseAuthorizationEndDate,
  parseAuthorizationStartDate,
  parseOptionalAuthorizationStartDate,
  parseAuthorizedHours,
  serviceAllowsAuthorizationHoursAndEndDateFields,
  serviceSupportsAuthorizedHoursFields,
  validateOptionalAuthorizationEndAgainstStart,
} from "./referral-authorization-fields";

describe("serviceSupportsAuthorizedHoursFields", () => {
  it("matches every production WRT / IJP / Job Coaching catalog variant", () => {
    // Observed on Wayfinder-Production services table.
    assert.equal(serviceSupportsAuthorizedHoursFields("Individual Job Placement (GA)"), true);
    assert.equal(serviceSupportsAuthorizedHoursFields("Individual Job Placement"), true);
    assert.equal(serviceSupportsAuthorizedHoursFields("Job Coaching (GA)"), true);
    assert.equal(serviceSupportsAuthorizedHoursFields("Job Coaching"), true);
    assert.equal(serviceSupportsAuthorizedHoursFields("Workplace Readiness Training (GA)"), true);
  });

  it("matches referral form labels and abbreviations", () => {
    assert.equal(serviceSupportsAuthorizedHoursFields("Workplace Readiness Training"), true);
    assert.equal(serviceSupportsAuthorizedHoursFields("IJP"), true);
    assert.equal(serviceSupportsAuthorizedHoursFields("WRT"), true);
    assert.equal(serviceSupportsAuthorizedHoursFields("Individual Job Placement (IJP)"), true);
  });

  it("covers the AUTHORIZED_HOURS_SERVICE_NAMES constant list", () => {
    for (const name of AUTHORIZED_HOURS_SERVICE_NAMES) {
      assert.equal(
        serviceSupportsAuthorizedHoursFields(name),
        true,
        `expected support for ${name}`
      );
    }
  });

  it("excludes other services and empty values from the historical affinity list", () => {
    assert.equal(
      serviceSupportsAuthorizedHoursFields("Traditional Supported Employment (GA)"),
      false
    );
    assert.equal(serviceSupportsAuthorizedHoursFields("Supported Employment"), false);
    assert.equal(serviceSupportsAuthorizedHoursFields(null), false);
    assert.equal(serviceSupportsAuthorizedHoursFields(""), false);
  });
});

describe("serviceAllowsAuthorizationHoursAndEndDateFields", () => {
  it("allows optional hours/end date entry for every named service", () => {
    assert.equal(
      serviceAllowsAuthorizationHoursAndEndDateFields("Traditional Supported Employment"),
      true
    );
    assert.equal(serviceAllowsAuthorizationHoursAndEndDateFields("PTS Job Preparation"), true);
    assert.equal(serviceAllowsAuthorizationHoursAndEndDateFields("PTS Job Placement"), true);
    assert.equal(
      serviceAllowsAuthorizationHoursAndEndDateFields("Customized Supported Employment"),
      true
    );
    assert.equal(
      serviceAllowsAuthorizationHoursAndEndDateFields("Workplace Readiness Training"),
      true
    );
  });

  it("rejects blank service names", () => {
    assert.equal(serviceAllowsAuthorizationHoursAndEndDateFields(null), false);
    assert.equal(serviceAllowsAuthorizationHoursAndEndDateFields(""), false);
    assert.equal(serviceAllowsAuthorizationHoursAndEndDateFields("   "), false);
  });
});

describe("validateOptionalAuthorizationEndAgainstStart", () => {
  it("allows blank end dates", () => {
    assert.deepEqual(
      validateOptionalAuthorizationEndAgainstStart({
        startDate: "2026-01-01",
        endDate: null,
      }),
      { ok: true }
    );
  });

  it("blocks when end is clearly before start", () => {
    const bad = validateOptionalAuthorizationEndAgainstStart({
      startDate: "2026-06-01",
      endDate: "2026-05-01",
    });
    assert.equal(bad.ok, false);
  });

  it("allows end on or after start", () => {
    assert.equal(
      validateOptionalAuthorizationEndAgainstStart({
        startDate: "2026-01-01",
        endDate: "2026-01-01",
      }).ok,
      true
    );
  });
});

describe("parseAuthorizedHours", () => {
  it("allows empty optional values", () => {
    assert.deepEqual(parseAuthorizedHours(null), { ok: true, value: null });
    assert.deepEqual(parseAuthorizedHours(""), { ok: true, value: null });
    assert.deepEqual(parseAuthorizedHours("  "), { ok: true, value: null });
    assert.deepEqual(parseAuthorizedHours(undefined), { ok: true, value: null });
  });

  it("accepts non-negative numbers", () => {
    assert.deepEqual(parseAuthorizedHours(0), { ok: true, value: 0 });
    assert.deepEqual(parseAuthorizedHours("12.5"), { ok: true, value: 12.5 });
    assert.deepEqual(parseAuthorizedHours(40), { ok: true, value: 40 });
  });

  it("rejects negatives and non-numeric input", () => {
    assert.equal(parseAuthorizedHours(-1).ok, false);
    assert.equal(parseAuthorizedHours("-3").ok, false);
    assert.equal(parseAuthorizedHours("abc").ok, false);
    assert.equal(parseAuthorizedHours(Number.NaN).ok, false);
  });
});

describe("parseAuthorizationEndDate", () => {
  it("allows empty optional values", () => {
    assert.deepEqual(parseAuthorizationEndDate(null), { ok: true, value: null });
    assert.deepEqual(parseAuthorizationEndDate(""), { ok: true, value: null });
    assert.deepEqual(parseAuthorizationEndDate("  "), { ok: true, value: null });
  });

  it("accepts valid ISO dates", () => {
    assert.deepEqual(parseAuthorizationEndDate("2026-12-31"), {
      ok: true,
      value: "2026-12-31",
    });
  });

  it("rejects invalid dates", () => {
    assert.equal(parseAuthorizationEndDate("12/31/2026").ok, false);
    assert.equal(parseAuthorizationEndDate("2026-13-01").ok, false);
    assert.equal(parseAuthorizationEndDate("2026-02-30").ok, false);
    assert.equal(parseAuthorizationEndDate("not-a-date").ok, false);
  });
});

describe("parseOptionalAuthorizationStartDate", () => {
  it("allows empty values for optional Authorization Start Date across all services", () => {
    assert.deepEqual(parseOptionalAuthorizationStartDate(null), { ok: true, value: null });
    assert.deepEqual(parseOptionalAuthorizationStartDate(""), { ok: true, value: null });
  });

  it("accepts a valid start date", () => {
    assert.deepEqual(parseOptionalAuthorizationStartDate("2027-02-01"), {
      ok: true,
      value: "2027-02-01",
    });
  });

  it("required parser still rejects blank start dates", () => {
    assert.equal(parseAuthorizationStartDate("").ok, false);
    assert.deepEqual(parseAuthorizationStartDate("2027-02-01"), {
      ok: true,
      value: "2027-02-01",
    });
  });
});

describe("authorized hours field permissions", () => {
  it("lets assigned ES/TS roles view but not edit authorization fields", () => {
    assert.equal(canViewClientAuthorizedHoursFields("es"), true);
    assert.equal(canViewClientAuthorizedHoursFields("transition_specialist"), true);
    assert.equal(canEditClientAuthorizedHoursFields("es"), false);
    assert.equal(canEditClientAuthorizedHoursFields("transition_specialist"), false);
    assert.equal(canEditReferralAuthorizationFields("supervisor"), false);
  });

  it("lets admin tier and accountants write authorizations; retired hr cannot", () => {
    assert.equal(canViewClientAuthorizedHoursFields("hr"), false);
    assert.equal(canViewClientAuthorizedHoursFields("admin"), true);
    assert.equal(canViewClientAuthorizedHoursFields("super_admin"), true);
    assert.equal(canViewClientAuthorizedHoursFields("accountant"), true);
    assert.equal(canViewClientAuthorizedHoursFields("hospitality_specialist"), true);

    assert.equal(canEditClientAuthorizedHoursFields("hr"), false);
    assert.equal(canEditClientAuthorizedHoursFields("admin"), true);
    assert.equal(canEditClientAuthorizedHoursFields("operations_specialist"), true);
    assert.equal(canEditClientAuthorizedHoursFields("accountant"), true);
    assert.equal(canAddClientAuthorization("accountant"), true);
    assert.equal(canAddClientAuthorization("es"), false);
  });

  it("denies counselors and unrelated roles", () => {
    assert.equal(canViewClientAuthorizedHoursFields("counselor"), false);
    assert.equal(canEditClientAuthorizedHoursFields("counselor"), false);
    assert.equal(canViewClientAuthorizedHoursFields("client"), false);
    assert.equal(canEditClientAuthorizedHoursFields(null), false);
  });
});
