import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LEGACY_TSE_NEW_POLICY_START,
  LEGACY_TSE_WINDOW_END,
  LEGACY_TSE_WINDOW_START,
  compareCaseloadLegacyPriority,
  getLegacyTraditionalSeStatus,
  hasPostPolicyTraditionalSeAuthorization,
  isLegacyTraditionalSeClient,
  legacyTraditionalSeEnrollmentYmd,
  matchesCaseloadLegacyFilter,
  showLegacyTraditionalSeBadge,
} from "./legacy-traditional-se";

const prePolicyTse = {
  serviceName: "Traditional Supported Employment",
  referredAt: "2026-06-15",
  clientCreatedAt: "2026-06-01T12:00:00Z",
  authorizations: [
    { startDate: "2026-06-15", createdAt: "2026-06-14T10:00:00Z", endDate: null },
  ],
};

describe("legacy traditional SE constants", () => {
  it("documents the 90-day window ending the day before new-policy billing", () => {
    assert.equal(LEGACY_TSE_WINDOW_START, "2027-01-01");
    assert.equal(LEGACY_TSE_WINDOW_END, "2027-03-31");
    assert.equal(LEGACY_TSE_NEW_POLICY_START, "2027-04-01");
  });
});

describe("legacyTraditionalSeEnrollmentYmd", () => {
  it("prefers referred_at, then created_at, then earliest auth start", () => {
    assert.equal(
      legacyTraditionalSeEnrollmentYmd({
        referredAt: "2026-03-01",
        clientCreatedAt: "2026-01-01",
        authorizations: [{ startDate: "2025-12-01" }],
      }),
      "2026-03-01"
    );
    assert.equal(
      legacyTraditionalSeEnrollmentYmd({
        referredAt: null,
        clientCreatedAt: "2026-01-01T08:00:00Z",
        authorizations: [{ startDate: "2025-12-01" }],
      }),
      "2026-01-01"
    );
    assert.equal(
      legacyTraditionalSeEnrollmentYmd({
        referredAt: null,
        clientCreatedAt: null,
        authorizations: [{ startDate: "2026-08-01" }, { startDate: "2026-02-01" }],
      }),
      "2026-02-01"
    );
  });
});

describe("hasPostPolicyTraditionalSeAuthorization", () => {
  it("detects start_date or created_at on/after 2027-01-01", () => {
    assert.equal(
      hasPostPolicyTraditionalSeAuthorization([
        { startDate: "2027-01-01", createdAt: "2026-12-20" },
      ]),
      true
    );
    assert.equal(
      hasPostPolicyTraditionalSeAuthorization([
        { startDate: "2026-12-01", createdAt: "2027-01-15T00:00:00Z" },
      ]),
      true
    );
    assert.equal(
      hasPostPolicyTraditionalSeAuthorization([
        { startDate: "2026-12-01", createdAt: "2026-12-01", endDate: null },
      ]),
      false
    );
  });
});

describe("getLegacyTraditionalSeStatus", () => {
  it("returns upcoming in Dec 2026 preview for qualifying open TSE", () => {
    const status = getLegacyTraditionalSeStatus(prePolicyTse, "2026-12-11");
    assert.equal(status.phase, "upcoming");
    assert.equal(status.isLegacy, false);
    assert.equal(status.showStaffBadge, true);
    assert.equal(status.qualifiesPrePolicy, true);
  });

  it("is active from 2027-01-01 through 2027-03-31", () => {
    assert.equal(getLegacyTraditionalSeStatus(prePolicyTse, "2027-01-01").phase, "active");
    assert.equal(getLegacyTraditionalSeStatus(prePolicyTse, "2027-02-15").isLegacy, true);
    assert.equal(getLegacyTraditionalSeStatus(prePolicyTse, "2027-03-31").phase, "active");
  });

  it("ends on/after 2027-04-01", () => {
    const status = getLegacyTraditionalSeStatus(prePolicyTse, "2027-04-01");
    assert.equal(status.phase, "ended");
    assert.equal(status.isLegacy, false);
    assert.equal(status.showStaffBadge, false);
  });

  it("excludes hired clients", () => {
    const status = getLegacyTraditionalSeStatus(
      { ...prePolicyTse, jobStartDate: "2026-11-01" },
      "2027-02-01"
    );
    assert.equal(status.phase, "none");
    assert.equal(isLegacyTraditionalSeClient({ ...prePolicyTse, jobStartDate: "2026-11-01" }, "2027-02-01"), false);
  });

  it("excludes clients with a new authorization on/after 2027-01-01", () => {
    const status = getLegacyTraditionalSeStatus(
      {
        ...prePolicyTse,
        authorizations: [
          ...prePolicyTse.authorizations,
          { startDate: "2027-01-10", createdAt: "2027-01-09" },
        ],
      },
      "2027-02-01"
    );
    assert.equal(status.phase, "none");
  });

  it("ignores non-TSE services and Customized Supported Employment", () => {
    assert.equal(
      getLegacyTraditionalSeStatus(
        { ...prePolicyTse, serviceName: "Individual Job Placement" },
        "2027-02-01"
      ).phase,
      "none"
    );
    assert.equal(
      getLegacyTraditionalSeStatus(
        { ...prePolicyTse, serviceName: "Customized Supported Employment" },
        "2027-02-01"
      ).phase,
      "none"
    );
  });

  it("matches Traditional Supported Employment (GA) catalog names", () => {
    assert.equal(
      showLegacyTraditionalSeBadge(
        { ...prePolicyTse, serviceName: "Traditional Supported Employment (GA)" },
        "2026-12-11"
      ),
      true
    );
  });

  it("treats open-ended pre-2027 TSE with unknown enrollment as qualifying", () => {
    const status = getLegacyTraditionalSeStatus(
      {
        serviceName: "Traditional Supported Employment",
        referredAt: null,
        clientCreatedAt: null,
        authorizations: [{ startDate: null, createdAt: null, endDate: null }],
      },
      "2027-02-01"
    );
    assert.equal(status.qualifiesPrePolicy, true);
    assert.equal(status.isLegacy, true);
  });

  it("does not tag clients enrolled on/after 2027-01-01", () => {
    const status = getLegacyTraditionalSeStatus(
      {
        serviceName: "Traditional Supported Employment",
        referredAt: "2027-01-15",
        authorizations: [{ startDate: "2027-01-15", createdAt: "2027-01-15" }],
      },
      "2027-02-01"
    );
    assert.equal(status.phase, "none");
  });
});

describe("caseload legacy filter and sort", () => {
  it("filters All / Billable / Legacy", () => {
    assert.equal(matchesCaseloadLegacyFilter("all", true), true);
    assert.equal(matchesCaseloadLegacyFilter("all", false), true);
    assert.equal(matchesCaseloadLegacyFilter("billable", false), true);
    assert.equal(matchesCaseloadLegacyFilter("billable", true), false);
    assert.equal(matchesCaseloadLegacyFilter("legacy", true), true);
    assert.equal(matchesCaseloadLegacyFilter("legacy", false), false);
  });

  it("sorts billable ahead of Legacy", () => {
    assert.ok(compareCaseloadLegacyPriority(false, true) < 0);
    assert.ok(compareCaseloadLegacyPriority(true, false) > 0);
    assert.equal(compareCaseloadLegacyPriority(true, true), 0);
  });
});
