import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clientExcludedFromAuthorizationActiveSurfaces,
  shouldSyncCurrentAuthorizationToClientRow,
} from "./client-authorizations";

describe("archived/discarded/demo authorization surfaces", () => {
  it("excludes archived clients from active auth surfaces", () => {
    assert.equal(
      clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: "2026-01-01T00:00:00.000Z",
        intakeStatus: "active",
        isDemo: false,
      }),
      true
    );
    assert.equal(
      shouldSyncCurrentAuthorizationToClientRow({
        archivedAt: "2026-01-01T00:00:00.000Z",
      }),
      false
    );
  });

  it("excludes discarded clients", () => {
    assert.equal(
      clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: null,
        intakeStatus: "discarded",
      }),
      true
    );
    assert.equal(
      shouldSyncCurrentAuthorizationToClientRow({
        intakeStatus: "Discarded",
      }),
      false
    );
  });

  it("excludes demo clients", () => {
    assert.equal(
      clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: null,
        intakeStatus: "active",
        isDemo: true,
      }),
      true
    );
  });

  it("allows active non-demo clients for sync and badges/notifications", () => {
    assert.equal(
      clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: null,
        intakeStatus: "active",
        isDemo: false,
      }),
      false
    );
    assert.equal(
      shouldSyncCurrentAuthorizationToClientRow({
        archivedAt: null,
        intakeStatus: "active",
        isDemo: null,
      }),
      true
    );
  });

  it("treats pending-archive (future archived_at) as excluded so they stay off active lists", () => {
    assert.equal(
      clientExcludedFromAuthorizationActiveSurfaces({
        archivedAt: "2099-01-01T00:00:00.000Z",
      }),
      true
    );
  });
});
