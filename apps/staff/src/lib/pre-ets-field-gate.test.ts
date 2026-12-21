import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { preEtsUnreleasedRosterHiddenFromRole } from "./pre-ets-field-gate";

const overrideOff = { worksheet_testing_override_enabled: false };
const overrideOn = { worksheet_testing_override_enabled: true };

describe("preEtsUnreleasedRosterHiddenFromRole", () => {
  it("hides nothing when worksheet testing override is off", () => {
    for (const role of [
      "es",
      "supervisor",
      "accountant",
      "admin",
      "super_admin",
      "operations_specialist",
    ]) {
      assert.equal(preEtsUnreleasedRosterHiddenFromRole(role, overrideOff), false, role);
    }
  });

  it("allows Admin, Super Admin, and Accounts Specialist while override is on", () => {
    assert.equal(preEtsUnreleasedRosterHiddenFromRole("super_admin", overrideOn), false);
    assert.equal(preEtsUnreleasedRosterHiddenFromRole("admin", overrideOn), false);
    assert.equal(preEtsUnreleasedRosterHiddenFromRole("accountant", overrideOn), false);
  });

  it("keeps other non-admin roles hidden while override is on", () => {
    for (const role of [
      "es",
      "transition_specialist",
      "supervisor",
      "instructor",
      "operations_specialist",
      "vocational_director",
      "transition_director",
    ]) {
      assert.equal(preEtsUnreleasedRosterHiddenFromRole(role, overrideOn), true, role);
    }
  });
});
