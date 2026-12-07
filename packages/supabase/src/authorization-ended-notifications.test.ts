import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { authorizationEndedYesterdayOrEarlier } from "./authorization-warnings-ended-helpers";

describe("authorizationEndedYesterdayOrEarlier", () => {
  it("is true only after the end date (ET calendar)", () => {
    assert.equal(authorizationEndedYesterdayOrEarlier("2026-06-30", "2026-07-01"), true);
    assert.equal(authorizationEndedYesterdayOrEarlier("2026-06-30", "2026-06-30"), false);
    assert.equal(authorizationEndedYesterdayOrEarlier(null, "2026-07-01"), false);
  });
});