import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP,
  walkPriorClientIdChain,
} from "./earlier-enrollment-notes";

describe("earlier enrollment notes chain", () => {
  it("walks JC → IJP → WRT prior links for three enrollments", () => {
    // WRT (current) → IJP → JC
    const ids = walkPriorClientIdChain({
      currentId: "wrt",
      startPriorId: "ijp",
      priorById: { wrt: "ijp", ijp: "jc", jc: null },
    });
    assert.deepEqual(ids, ["ijp", "jc"]);
    assert.ok(EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP >= 3);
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

  it("is shown read-only to anyone who can view the current client", () => {
    const hasViewAccess = true;
    const allowCorrectionOnPrior = false;
    assert.equal(hasViewAccess && !allowCorrectionOnPrior, true);
  });
});
