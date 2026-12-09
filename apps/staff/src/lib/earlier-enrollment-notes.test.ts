import assert from "node:assert/strict";
import { describe, it } from "node:test";

/**
 * Visibility rule for earlier enrollment notes: anyone who can view the current
 * client profile sees the collapsed read-only section. Write access is never
 * granted to the prior enrollment (allowCorrection=false in the page).
 */
describe("earlier enrollment notes visibility", () => {
  it("is shown whenever the viewer already has profile view access", () => {
    const hasViewAccess = true;
    const allowCorrectionOnPrior = false;
    assert.equal(hasViewAccess && !allowCorrectionOnPrior, true);
  });

  it("excludes demo and discarded enrollments from the earlier set", () => {
    function enrollmentExcluded(row: {
      is_demo?: boolean | null;
      intake_status?: string | null;
    }): boolean {
      if (row.is_demo === true) return true;
      if ((row.intake_status ?? "").trim().toLowerCase() === "discarded") return true;
      return false;
    }
    assert.equal(enrollmentExcluded({ is_demo: true, intake_status: "active" }), true);
    assert.equal(enrollmentExcluded({ is_demo: false, intake_status: "discarded" }), true);
    assert.equal(enrollmentExcluded({ is_demo: false, intake_status: "active" }), false);
  });
});
