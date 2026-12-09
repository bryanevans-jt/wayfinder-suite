import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CASELOAD_ASSIGNEE_ROLES,
  caseloadAssigneeBypassesSupervisorTeamLink,
  caseloadAssigneeMutationGates,
  caseloadAssigneePickerLabel,
  caseloadAssigneeRoleLabel,
  isCaseloadAssigneeRole,
  roleMayWorkAssignedCaseload,
} from "./caseload-assignee";

describe("isCaseloadAssigneeRole", () => {
  it("allows ES, TS, supervisor, and vocational director only", () => {
    assert.equal(isCaseloadAssigneeRole("es"), true);
    assert.equal(isCaseloadAssigneeRole("transition_specialist"), true);
    assert.equal(isCaseloadAssigneeRole("supervisor"), true);
    assert.equal(isCaseloadAssigneeRole("vocational_director"), true);
    assert.equal(isCaseloadAssigneeRole("transition_director"), false);
    assert.equal(isCaseloadAssigneeRole("admin"), false);
    assert.equal(isCaseloadAssigneeRole("instructor"), false);
  });

  it("lists vocational_director in CASELOAD_ASSIGNEE_ROLES", () => {
    assert.ok((CASELOAD_ASSIGNEE_ROLES as readonly string[]).includes("vocational_director"));
    assert.ok(!(CASELOAD_ASSIGNEE_ROLES as readonly string[]).includes("transition_director"));
  });
});

describe("caseloadAssigneePickerLabel", () => {
  it("labels vocational directors with their role display name", () => {
    assert.equal(
      caseloadAssigneePickerLabel("Victoria Beil", "vocational_director"),
      "Victoria Beil (Director of Development & Vocational Services)"
    );
    assert.equal(caseloadAssigneeRoleLabel("vocational_director"), "Director of Development & Vocational Services");
  });
});

describe("caseloadAssigneeBypassesSupervisorTeamLink", () => {
  it("only vocational directors skip supervisor_es team membership", () => {
    assert.equal(caseloadAssigneeBypassesSupervisorTeamLink("vocational_director"), true);
    assert.equal(caseloadAssigneeBypassesSupervisorTeamLink("es"), false);
    assert.equal(caseloadAssigneeBypassesSupervisorTeamLink("supervisor"), false);
  });
});

describe("caseloadAssigneeMutationGates", () => {
  it("always requires assignee role even when caller has org-wide (admin) scope", () => {
    const gates = caseloadAssigneeMutationGates({
      callerRole: "admin",
      hasSupervisorScope: false,
      targetRole: "es",
    });
    assert.equal(gates.checkAssigneeRole, true);
    assert.equal(gates.checkDirectorClientScope, false);
    assert.equal(gates.checkSupervisorClientScope, false);
    assert.equal(gates.checkSupervisorTeamLink, false);
  });

  it("lets supervisors assign vocational directors without team-link membership", () => {
    const gates = caseloadAssigneeMutationGates({
      callerRole: "supervisor",
      hasSupervisorScope: true,
      targetRole: "vocational_director",
    });
    assert.equal(gates.checkAssigneeRole, true);
    assert.equal(gates.checkSupervisorClientScope, true);
    assert.equal(gates.checkSupervisorTeamLink, false);
  });

  it("still requires team link for ES targets under supervisor scope", () => {
    const gates = caseloadAssigneeMutationGates({
      callerRole: "supervisor",
      hasSupervisorScope: true,
      targetRole: "es",
    });
    assert.equal(gates.checkSupervisorTeamLink, true);
  });
});

describe("roleMayWorkAssignedCaseload", () => {
  it("includes vocational directors alongside field specialists and supervisors", () => {
    assert.equal(roleMayWorkAssignedCaseload("vocational_director"), true);
    assert.equal(roleMayWorkAssignedCaseload("es"), true);
    assert.equal(roleMayWorkAssignedCaseload("transition_specialist"), true);
    assert.equal(roleMayWorkAssignedCaseload("supervisor"), true);
    assert.equal(roleMayWorkAssignedCaseload("transition_director"), false);
    assert.equal(roleMayWorkAssignedCaseload("admin"), false);
  });
});
