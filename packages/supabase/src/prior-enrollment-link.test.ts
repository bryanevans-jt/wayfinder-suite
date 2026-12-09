import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP,
  canLinkPriorEnrollment,
  priorEnrollmentLinkWouldCycle,
  walkPriorClientIdChain,
} from "./prior-enrollment-link";

describe("canLinkPriorEnrollment", () => {
  it("allows admin tier and Accounts (same as renewal)", () => {
    assert.equal(canLinkPriorEnrollment("super_admin"), true);
    assert.equal(canLinkPriorEnrollment("admin"), true);
    assert.equal(canLinkPriorEnrollment("operations_specialist"), true);
    assert.equal(canLinkPriorEnrollment("accountant"), true);
    assert.equal(canLinkPriorEnrollment("es"), false);
    assert.equal(canLinkPriorEnrollment("supervisor"), false);
  });
});

describe("walkPriorClientIdChain", () => {
  it("walks the full A → B → C chain within the depth cap", () => {
    // Current WRT points at IJP; IJP points at JC (archived).
    const priorById = {
      wrt: "ijp",
      ijp: "jc",
      jc: null,
    };
    assert.deepEqual(
      walkPriorClientIdChain({
        currentId: "wrt",
        startPriorId: "ijp",
        priorById,
      }),
      ["ijp", "jc"]
    );
    assert.ok(EARLIER_ENROLLMENT_CHAIN_DEPTH_CAP >= 3);
  });

  it("stops on cycles and respects the depth cap", () => {
    const cyclic = { a: "b", b: "c", c: "a" };
    assert.deepEqual(
      walkPriorClientIdChain({
        currentId: "x",
        startPriorId: "a",
        priorById: cyclic,
      }),
      ["a", "b", "c"]
    );

    const long: Record<string, string | null> = {};
    for (let i = 0; i < 20; i++) long[`n${i}`] = `n${i + 1}`;
    long.n20 = null;
    const walked = walkPriorClientIdChain({
      currentId: "start",
      startPriorId: "n0",
      priorById: long,
      depthCap: 5,
    });
    assert.equal(walked.length, 5);
  });
});

describe("priorEnrollmentLinkWouldCycle", () => {
  it("rejects self-links and reverse links into an existing chain", () => {
    assert.equal(
      priorEnrollmentLinkWouldCycle({
        clientId: "wrt",
        proposedPriorId: "wrt",
        priorById: {},
      }),
      true
    );
    // WRT → IJP → JC; linking JC → WRT would cycle.
    assert.equal(
      priorEnrollmentLinkWouldCycle({
        clientId: "jc",
        proposedPriorId: "wrt",
        priorById: { wrt: "ijp", ijp: "jc", jc: null },
      }),
      true
    );
    assert.equal(
      priorEnrollmentLinkWouldCycle({
        clientId: "wrt",
        proposedPriorId: "ijp",
        priorById: { ijp: "jc", jc: null },
      }),
      false
    );
  });
});
