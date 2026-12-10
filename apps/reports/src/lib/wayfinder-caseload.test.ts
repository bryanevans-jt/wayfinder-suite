import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  reportingCaseloadScopeIsOrgWide,
  roleMayUseReportingCaseloadApis,
} from "./wayfinder-caseload";

describe("roleMayUseReportingCaseloadApis", () => {
  it("allows field specialists, supervisors, admin tier, and vocational_director", () => {
    for (const role of [
      "es",
      "transition_specialist",
      "supervisor",
      "admin",
      "operations_specialist",
      "super_admin",
      "vocational_director",
    ] as const) {
      assert.equal(roleMayUseReportingCaseloadApis(role), true, role);
    }
  });

  it("rejects transition_director and unrelated roles", () => {
    assert.equal(roleMayUseReportingCaseloadApis("transition_director"), false);
    assert.equal(roleMayUseReportingCaseloadApis("counselor"), false);
    assert.equal(roleMayUseReportingCaseloadApis("accountant"), false);
    assert.equal(roleMayUseReportingCaseloadApis(null), false);
  });
});

describe("reportingCaseloadScopeIsOrgWide", () => {
  it("treats vocational_director like admin tier (any client, including archived)", () => {
    assert.equal(reportingCaseloadScopeIsOrgWide("vocational_director"), true);
    assert.equal(reportingCaseloadScopeIsOrgWide("admin"), true);
    assert.equal(reportingCaseloadScopeIsOrgWide("operations_specialist"), true);
    assert.equal(reportingCaseloadScopeIsOrgWide("super_admin"), true);
  });

  it("keeps field, supervisor, and transition_director scoped (not org-wide)", () => {
    assert.equal(reportingCaseloadScopeIsOrgWide("es"), false);
    assert.equal(reportingCaseloadScopeIsOrgWide("supervisor"), false);
    assert.equal(reportingCaseloadScopeIsOrgWide("transition_director"), false);
  });
});
