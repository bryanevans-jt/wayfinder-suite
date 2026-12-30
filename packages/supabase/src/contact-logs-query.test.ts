import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contactLogDisplayText } from "./contact-logs-query";

describe("contactLogDisplayText", () => {
  it("prefers public_outcome for counselor / VPR / GVRA copy", () => {
    assert.equal(
      contactLogDisplayText({
        public_outcome: "Progress note for counselor",
        notes: "Internal ES note",
        outcome: "Legacy",
      }),
      "Progress note for counselor"
    );
  });

  it("never falls back to internal notes when public fields are empty", () => {
    assert.equal(
      contactLogDisplayText({
        public_outcome: null,
        notes: "Internal ES note only",
        outcome: null,
      }),
      ""
    );
  });

  it("falls back to legacy outcome when public_outcome is empty", () => {
    assert.equal(
      contactLogDisplayText({
        public_outcome: "  ",
        notes: "Internal ES note",
        outcome: "Legacy public outcome",
      }),
      "Legacy public outcome"
    );
  });
});
