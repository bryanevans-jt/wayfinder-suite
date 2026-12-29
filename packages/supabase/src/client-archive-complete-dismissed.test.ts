import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clientArchiveLocksCasework,
  isCompleteOrDismissedStageTitle,
  isTerminalStageTitle,
} from "./client-archive";

describe("isCompleteOrDismissedStageTitle", () => {
  it("matches Complete and Dismissed only", () => {
    assert.equal(isCompleteOrDismissedStageTitle("Complete"), true);
    assert.equal(isCompleteOrDismissedStageTitle("dismissed"), true);
    assert.equal(isCompleteOrDismissedStageTitle("  Complete  "), true);
    assert.equal(isCompleteOrDismissedStageTitle("Closed"), false);
    assert.equal(isCompleteOrDismissedStageTitle("Closed Successfully"), false);
    assert.equal(isCompleteOrDismissedStageTitle("Services Interrupted"), false);
    assert.equal(isCompleteOrDismissedStageTitle("Active"), false);
    assert.equal(isCompleteOrDismissedStageTitle(null), false);
  });

  it("remains a subset of terminal stages", () => {
    assert.equal(isTerminalStageTitle("Complete"), true);
    assert.equal(isTerminalStageTitle("Dismissed"), true);
    assert.equal(isCompleteOrDismissedStageTitle("Complete"), true);
    assert.equal(isCompleteOrDismissedStageTitle("Closed"), false);
    assert.equal(isTerminalStageTitle("Closed"), true);
  });
});

describe("clientArchiveLocksCasework", () => {
  const now = Date.parse("2026-12-15T15:00:00.000Z");

  it("locks while pending archive and when fully archived", () => {
    assert.equal(clientArchiveLocksCasework("2026-12-16T15:00:00.000Z", now), true);
    assert.equal(clientArchiveLocksCasework("2026-12-14T15:00:00.000Z", now), true);
    assert.equal(clientArchiveLocksCasework(null, now), false);
    assert.equal(clientArchiveLocksCasework("", now), false);
  });
});
