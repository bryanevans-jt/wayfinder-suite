import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canAssignAsClientSupervisor } from "./roles";
import {
  pickDeterministicUserId,
  resolveClientSupervisorFromCandidates,
  selectActiveVocationalDirectorId,
} from "./default-client-supervisor";

describe("canAssignAsClientSupervisor", () => {
  it("allows regional supervisors and vocational directors", () => {
    assert.equal(canAssignAsClientSupervisor("supervisor"), true);
    assert.equal(canAssignAsClientSupervisor("vocational_director"), true);
    assert.equal(canAssignAsClientSupervisor("es"), false);
    assert.equal(canAssignAsClientSupervisor("admin"), false);
  });
});

describe("selectActiveVocationalDirectorId", () => {
  it("returns null when there are no active directors", () => {
    assert.equal(selectActiveVocationalDirectorId([]), null);
    assert.equal(
      selectActiveVocationalDirectorId([{ id: "vd-1", is_active: false }]),
      null
    );
  });

  it("returns the only active director", () => {
    assert.equal(
      selectActiveVocationalDirectorId([
        { id: "vd-inactive", is_active: false },
        { id: "vd-active", is_active: true },
      ]),
      "vd-active"
    );
  });

  it("picks deterministically by id when multiple are active", () => {
    assert.equal(
      selectActiveVocationalDirectorId([
        { id: "vd-z", is_active: true },
        { id: "vd-a", is_active: true },
        { id: "vd-m", is_active: true },
      ]),
      "vd-a"
    );
  });
});

describe("pickDeterministicUserId", () => {
  it("dedupes and sorts", () => {
    assert.equal(pickDeterministicUserId(["b", "a", "b", ""]), "a");
    assert.equal(pickDeterministicUserId([]), null);
  });
});

describe("resolveClientSupervisorFromCandidates", () => {
  it("prefers office-linked client supervisors when present", () => {
    assert.equal(
      resolveClientSupervisorFromCandidates({
        linkedProfiles: [
          { id: "sup-office", role: "supervisor", is_active: true },
          { id: "sup-other", role: "supervisor", is_active: true },
        ],
        preferredUserIds: ["sup-office"],
        defaultVocationalDirectorId: "vd-default",
      }),
      "sup-office"
    );
  });

  it("accepts linked vocational directors as valid supervisors", () => {
    assert.equal(
      resolveClientSupervisorFromCandidates({
        linkedProfiles: [
          { id: "vd-linked", role: "vocational_director", is_active: true },
          { id: "es-linked", role: "es", is_active: true },
        ],
        defaultVocationalDirectorId: "vd-default",
      }),
      "vd-linked"
    );
  });

  it("falls back to the default vocational director when links are empty or invalid", () => {
    assert.equal(
      resolveClientSupervisorFromCandidates({
        linkedProfiles: [{ id: "es-1", role: "es", is_active: true }],
        defaultVocationalDirectorId: "vd-default",
      }),
      "vd-default"
    );
    assert.equal(
      resolveClientSupervisorFromCandidates({
        linkedProfiles: [],
        defaultVocationalDirectorId: "vd-default",
      }),
      "vd-default"
    );
  });

  it("leaves supervisor empty when there is no linked match and no default director", () => {
    assert.equal(
      resolveClientSupervisorFromCandidates({
        linkedProfiles: [{ id: "es-1", role: "es", is_active: true }],
        defaultVocationalDirectorId: null,
      }),
      null
    );
  });

  it("ignores inactive linked supervisors", () => {
    assert.equal(
      resolveClientSupervisorFromCandidates({
        linkedProfiles: [
          { id: "sup-old", role: "supervisor", is_active: false },
          { id: "vd-old", role: "vocational_director", is_active: false },
        ],
        defaultVocationalDirectorId: "vd-default",
      }),
      "vd-default"
    );
  });
});
