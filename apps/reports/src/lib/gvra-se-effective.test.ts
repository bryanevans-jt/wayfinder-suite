import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GVRA_SE_2027_EFFECTIVE_MONTH,
  isGvraSe2027ServiceMonth,
} from "./gvra-se-effective";

describe("isGvraSe2027ServiceMonth", () => {
  it("rejects months before 2027-01", () => {
    assert.equal(isGvraSe2027ServiceMonth("2026-12"), false);
    assert.equal(isGvraSe2027ServiceMonth("2026-01"), false);
    assert.equal(isGvraSe2027ServiceMonth("2025-06"), false);
  });

  it("accepts 2027-01 and later months", () => {
    assert.equal(isGvraSe2027ServiceMonth(GVRA_SE_2027_EFFECTIVE_MONTH), true);
    assert.equal(isGvraSe2027ServiceMonth("2027-01"), true);
    assert.equal(isGvraSe2027ServiceMonth("2027-02"), true);
    assert.equal(isGvraSe2027ServiceMonth("2028-01"), true);
  });

  it("rejects invalid month strings", () => {
    assert.equal(isGvraSe2027ServiceMonth(""), false);
    assert.equal(isGvraSe2027ServiceMonth("2027"), false);
    assert.equal(isGvraSe2027ServiceMonth("2027-1"), false);
    assert.equal(isGvraSe2027ServiceMonth("2027-13"), false);
    assert.equal(isGvraSe2027ServiceMonth("2027-00"), false);
    assert.equal(isGvraSe2027ServiceMonth("not-a-month"), false);
  });

  it("trims whitespace before evaluating", () => {
    assert.equal(isGvraSe2027ServiceMonth("  2027-01  "), true);
    assert.equal(isGvraSe2027ServiceMonth("  2026-12  "), false);
  });
});
