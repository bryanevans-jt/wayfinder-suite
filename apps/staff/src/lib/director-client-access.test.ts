import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { vocationalDirectorMaySeeClient } from "@wayfinder/supabase/director-scope";
import {
  clientAssignmentLockedByArchive,
  esClientReassignmentNeedsConfirm,
} from "./director-client-access";

describe("esClientReassignmentNeedsConfirm", () => {
  it("does not require confirm when assigning to an unassigned client", () => {
    assert.equal(
      esClientReassignmentNeedsConfirm({
        currentAssigneeIds: [],
        nextEsUserId: "es-1",
      }),
      false
    );
  });

  it("requires confirm when replacing a different specialist", () => {
    assert.equal(
      esClientReassignmentNeedsConfirm({
        currentAssigneeIds: ["es-1"],
        nextEsUserId: "es-2",
      }),
      true
    );
  });

  it("requires confirm when multiple co-assigned specialists would be cleared", () => {
    assert.equal(
      esClientReassignmentNeedsConfirm({
        currentAssigneeIds: ["es-1", "es-2"],
        nextEsUserId: "es-1",
      }),
      true
    );
  });

  it("requires confirm when clearing an existing assignment", () => {
    assert.equal(
      esClientReassignmentNeedsConfirm({
        currentAssigneeIds: ["es-1"],
        nextEsUserId: null,
      }),
      true
    );
  });

  it("skips confirm when saving the same single assignee", () => {
    assert.equal(
      esClientReassignmentNeedsConfirm({
        currentAssigneeIds: ["es-1"],
        nextEsUserId: "es-1",
      }),
      false
    );
  });
});

describe("clientAssignmentLockedByArchive", () => {
  it("locks fully archived and pending-archive clients", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 60_000).toISOString();
    assert.equal(clientAssignmentLockedByArchive(past), true);
    assert.equal(clientAssignmentLockedByArchive(future), true);
    assert.equal(clientAssignmentLockedByArchive(null), false);
  });
});

describe("vocationalDirectorMaySeeClient (list/helper parity)", () => {
  it("keeps archived-eligible active clients and drops discarded/demo", () => {
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "active", isDemo: false }),
      true
    );
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "discarded", isDemo: false }),
      false
    );
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "active", isDemo: true }),
      false
    );
  });
});
