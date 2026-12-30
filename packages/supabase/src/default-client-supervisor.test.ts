import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canAssignAsClientSupervisor } from "./roles";
import { DEFAULT_CLIENT_SUPERVISOR_EMAIL } from "./default-client-supervisor";

describe("default client supervisor", () => {
  it("pins the org default supervisor email", () => {
    assert.equal(
      DEFAULT_CLIENT_SUPERVISOR_EMAIL,
      "victoria.beil@thejoshuatree.org"
    );
  });

  it("allows regional supervisors and vocational directors", () => {
    assert.equal(canAssignAsClientSupervisor("supervisor"), true);
    assert.equal(canAssignAsClientSupervisor("vocational_director"), true);
    assert.equal(canAssignAsClientSupervisor("es"), false);
    assert.equal(canAssignAsClientSupervisor("admin"), false);
  });
});
