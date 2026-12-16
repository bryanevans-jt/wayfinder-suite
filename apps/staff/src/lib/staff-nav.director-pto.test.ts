import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { staffNavSectionsForRole } from "./staff-nav";

function navHrefs(role: string): string[] {
  return staffNavSectionsForRole(role, false, false).flatMap((s) =>
    s.items.map((i) => i.href)
  );
}

describe("director PTO nav", () => {
  it("includes PTO for vocational_director and transition_director", () => {
    for (const role of ["vocational_director", "transition_director"]) {
      assert.ok(
        navHrefs(role).includes("/dashboard/pto"),
        `${role} should see PTO in the sidebar`
      );
    }
  });

  it("excludes PTO for counselors and other roles without PTO nav", () => {
    for (const role of ["counselor", "gvra_supervisor"]) {
      assert.ok(
        !navHrefs(role).includes("/dashboard/pto"),
        `${role} should not see PTO in the sidebar`
      );
    }
  });
});

