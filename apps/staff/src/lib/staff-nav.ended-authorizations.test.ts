import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { staffNavSectionsForRole } from "./staff-nav";

function hasEndedAuthNav(role: string): boolean {
  const sections = staffNavSectionsForRole(role, false, false);
  return sections.some((s) =>
    s.items.some((i) => i.href === "/dashboard/ended-authorizations")
  );
}

describe("Ended Authorizations nav", () => {
  it("shows for Super Admin, Admin, Ops, Accounts, and vocational director", () => {
    for (const role of [
      "super_admin",
      "admin",
      "operations_specialist",
      "accountant",
      "vocational_director",
    ]) {
      assert.equal(hasEndedAuthNav(role), true, role);
    }
  });

  it("hides for transition director, field specialists, and supervisors", () => {
    assert.equal(hasEndedAuthNav("transition_director"), false);
    assert.equal(hasEndedAuthNav("es"), false);
    assert.equal(hasEndedAuthNav("transition_specialist"), false);
    assert.equal(hasEndedAuthNav("supervisor"), false);
  });
});
