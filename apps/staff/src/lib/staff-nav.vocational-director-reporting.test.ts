import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildReportsAppUrl } from "@wayfinder/branding";
import { staffNavSectionsForRole } from "./staff-nav";

function oversightHrefs(role: string): string[] {
  const sections = staffNavSectionsForRole(role, false, false);
  const oversight = sections.find((s) => s.label === "Oversight");
  return (oversight?.items ?? []).map((i) => i.href);
}

describe("vocational director Submit Reports nav", () => {
  const reportsHref = buildReportsAppUrl("/reports");

  it("shows Submit Reports for vocational_director only", () => {
    const hrefs = oversightHrefs("vocational_director");
    assert.ok(
      hrefs.includes(reportsHref),
      "vocational_director should see Submit Reports under Oversight"
    );
  });

  it("hides Submit Reports from transition_director", () => {
    const hrefs = oversightHrefs("transition_director");
    assert.ok(
      !hrefs.includes(reportsHref),
      "transition_director should not see Submit Reports"
    );
  });
});
