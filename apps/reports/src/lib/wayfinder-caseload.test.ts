import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  reportingCaseloadScopeIsOrgWide,
  reportingStatesForRole,
  roleMayUseReportingCaseloadApis,
} from "./wayfinder-caseload";

describe("roleMayUseReportingCaseloadApis", () => {
  it("allows field specialists, supervisors, admin tier, and both directors", () => {
    for (const role of [
      "es",
      "transition_specialist",
      "supervisor",
      "admin",
      "operations_specialist",
      "super_admin",
      "vocational_director",
      "transition_director",
    ] as const) {
      assert.equal(roleMayUseReportingCaseloadApis(role), true, role);
    }
  });

  it("rejects unrelated roles", () => {
    assert.equal(roleMayUseReportingCaseloadApis("counselor"), false);
    assert.equal(roleMayUseReportingCaseloadApis("accountant"), false);
    assert.equal(roleMayUseReportingCaseloadApis("instructor"), false);
    assert.equal(roleMayUseReportingCaseloadApis(null), false);
  });
});

describe("reportingCaseloadScopeIsOrgWide", () => {
  it("treats both directors like admin tier (any client, including archived)", () => {
    assert.equal(reportingCaseloadScopeIsOrgWide("vocational_director"), true);
    assert.equal(reportingCaseloadScopeIsOrgWide("transition_director"), true);
    assert.equal(reportingCaseloadScopeIsOrgWide("admin"), true);
    assert.equal(reportingCaseloadScopeIsOrgWide("operations_specialist"), true);
    assert.equal(reportingCaseloadScopeIsOrgWide("super_admin"), true);
  });

  it("keeps field and supervisor scoped (not org-wide)", () => {
    assert.equal(reportingCaseloadScopeIsOrgWide("es"), false);
    assert.equal(reportingCaseloadScopeIsOrgWide("supervisor"), false);
    assert.equal(reportingCaseloadScopeIsOrgWide("transition_specialist"), false);
  });
});

describe("reportingStatesForRole / getAvailableReportingStates", () => {
  it("returns GA for formal-reporting roles even with no caseload", () => {
    for (const role of [
      "es",
      "transition_specialist",
      "supervisor",
      "vocational_director",
      "transition_director",
      "admin",
      "operations_specialist",
      "super_admin",
    ] as const) {
      assert.deepEqual(reportingStatesForRole(role), ["GA"], role);
    }
  });

  it("returns nothing for roles without formal reporting access", () => {
    assert.deepEqual(reportingStatesForRole("counselor"), []);
    assert.deepEqual(reportingStatesForRole("accountant"), []);
    assert.deepEqual(reportingStatesForRole("instructor"), []);
    assert.deepEqual(reportingStatesForRole("gvra_supervisor"), []);
    assert.deepEqual(reportingStatesForRole(null), []);
  });
});
