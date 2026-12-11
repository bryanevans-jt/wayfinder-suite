import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canPickIjpAttestationMonth,
  roleMayAccessAssignedIjpSignature,
} from "./ijp-field-access";
import { roleMayWorkAssignedCaseload } from "@wayfinder/supabase/caseload-assignee";

describe("assigned vocational director IJP / contact-log role gates", () => {
  it("lets vocational directors pick IJP attestation months", () => {
    assert.equal(canPickIjpAttestationMonth("vocational_director"), true);
    assert.equal(canPickIjpAttestationMonth("es"), true);
    assert.equal(canPickIjpAttestationMonth("transition_director"), false);
  });

  it("includes vocational directors in assigned IJP signature access roles", () => {
    assert.equal(roleMayAccessAssignedIjpSignature("vocational_director"), true);
    assert.equal(roleMayAccessAssignedIjpSignature("es"), true);
    assert.equal(roleMayAccessAssignedIjpSignature("transition_director"), false);
  });

  it("includes vocational directors on contact-log write surfaces (org-wide access mode)", () => {
    assert.equal(roleMayWorkAssignedCaseload("vocational_director"), true);
    assert.equal(roleMayWorkAssignedCaseload("transition_director"), false);
  });
});
