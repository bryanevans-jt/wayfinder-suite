import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildClientActivityFeed } from "./client-activity-feed";
import { formatClientActivityBilledHoursLabel } from "./client-activity-timeline";

describe("formatClientActivityBilledHoursLabel", () => {
  it("formats singular and plural half-hour amounts", () => {
    assert.equal(formatClientActivityBilledHoursLabel(1), "1 hr billed");
    assert.equal(formatClientActivityBilledHoursLabel(1.5), "1.5 hrs billed");
    assert.equal(formatClientActivityBilledHoursLabel(2), "2 hrs billed");
  });
});

describe("buildClientActivityFeed billed_hours", () => {
  it("copies positive billed_hours onto contact items only", () => {
    const feed = buildClientActivityFeed({
      logs: [
        {
          id: "with-hours",
          created_at: "2026-12-01T12:00:00.000Z",
          public_outcome: "Called",
          billed_hours: 1.5,
        },
        {
          id: "zero",
          created_at: "2026-12-01T13:00:00.000Z",
          public_outcome: "Note",
          billed_hours: 0,
        },
      ],
    });
    const withHours = feed.find((item) => item.id === "with-hours");
    const zero = feed.find((item) => item.id === "zero");
    assert.equal(withHours?.kind, "contact");
    if (withHours?.kind === "contact") {
      assert.equal(withHours.billed_hours, 1.5);
    }
    assert.equal(zero?.kind, "contact");
    if (zero?.kind === "contact") {
      assert.equal(zero.billed_hours, undefined);
    }
  });
});
