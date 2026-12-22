import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { roleMayAccessSeTimesheetSignature } from "./se-timesheet-signature-access";

describe("roleMayAccessSeTimesheetSignature", () => {
  it("allows field, supervisor, admin-tier, accountant, and vocational director roles", () => {
    assert.equal(roleMayAccessSeTimesheetSignature("es"), true);
    assert.equal(roleMayAccessSeTimesheetSignature("transition_specialist"), true);
    assert.equal(roleMayAccessSeTimesheetSignature("supervisor"), true);
    assert.equal(roleMayAccessSeTimesheetSignature("admin"), true);
    assert.equal(roleMayAccessSeTimesheetSignature("super_admin"), true);
    assert.equal(roleMayAccessSeTimesheetSignature("operations_specialist"), true);
    assert.equal(roleMayAccessSeTimesheetSignature("accountant"), true);
    assert.equal(roleMayAccessSeTimesheetSignature("vocational_director"), true);
  });

  it("blocks counselor and unrelated roles", () => {
    assert.equal(roleMayAccessSeTimesheetSignature("counselor"), false);
    assert.equal(roleMayAccessSeTimesheetSignature("client"), false);
    assert.equal(roleMayAccessSeTimesheetSignature(null), false);
  });
});
