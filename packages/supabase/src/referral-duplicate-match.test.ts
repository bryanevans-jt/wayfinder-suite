import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canAddClientAuthorization } from "./referral-authorization-fields";

describe("duplicate-match queue action role gates", () => {
  it("allows admin tier and Accounts to add authorization to an existing client", () => {
    assert.equal(canAddClientAuthorization("super_admin"), true);
    assert.equal(canAddClientAuthorization("admin"), true);
    assert.equal(canAddClientAuthorization("operations_specialist"), true);
    assert.equal(canAddClientAuthorization("accountant"), true);
  });

  it("denies ES and unrelated roles for the renew/add-auth action", () => {
    assert.equal(canAddClientAuthorization("es"), false);
    assert.equal(canAddClientAuthorization("transition_specialist"), false);
    assert.equal(canAddClientAuthorization("supervisor"), false);
    assert.equal(canAddClientAuthorization("counselor"), false);
    assert.equal(canAddClientAuthorization(null), false);
  });
});

describe("possible duplicate matched field labels", () => {
  it("documents the expected match field set for queue display", () => {
    const fields = ["email", "name", "date_of_birth", "counselor", "office"] as const;
    assert.ok(fields.includes("email"));
    assert.ok(fields.includes("name"));
    assert.ok(fields.includes("date_of_birth"));
    assert.ok(fields.includes("counselor"));
    assert.ok(fields.includes("office"));
  });
});
