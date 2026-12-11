import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  esAssignmentAuditDedupeKey,
  mergeAssignmentAuditEvents,
  recordEsAssignmentChangedEvent,
} from "./es-assignment-audit";

describe("esAssignmentAuditDedupeKey", () => {
  it("keys by client, after specialist, and calendar day", () => {
    assert.equal(
      esAssignmentAuditDedupeKey({
        clientId: "c1",
        afterEsUserId: "es-1",
        createdAtIso: "2026-03-15T12:00:00.000Z",
      }),
      "c1|es-1|2026-03-15"
    );
    assert.equal(
      esAssignmentAuditDedupeKey({
        clientId: "c1",
        afterEsUserId: null,
        createdAtIso: "2026-03-15T23:59:59.000Z",
      }),
      "c1|none|2026-03-15"
    );
  });
});

describe("mergeAssignmentAuditEvents", () => {
  it("prefers intake rows and drops duplicate KRA history for the same client/after/day", () => {
    const merged = mergeAssignmentAuditEvents([
      {
        id: "kra-1",
        clientId: "c1",
        afterEsUserId: "es-2",
        createdAtIso: "2026-03-15T10:00:00.000Z",
        prefer: false,
      },
      {
        id: "intake-1",
        clientId: "c1",
        afterEsUserId: "es-2",
        createdAtIso: "2026-03-15T11:00:00.000Z",
        prefer: true,
      },
      {
        id: "kra-2",
        clientId: "c1",
        afterEsUserId: "es-3",
        createdAtIso: "2026-03-16T09:00:00.000Z",
        prefer: false,
      },
    ]);
    assert.deepEqual(
      merged.map((r) => r.id),
      ["intake-1", "kra-2"]
    );
  });
});

describe("recordEsAssignmentChangedEvent", () => {
  it("skips no-op when before and after match", async () => {
    let inserts = 0;
    const admin = {
      from() {
        return {
          insert: async () => {
            inserts += 1;
            return { error: null };
          },
        };
      },
    };
    const wrote = await recordEsAssignmentChangedEvent(admin as never, {
      clientId: "c1",
      beforeEsUserId: "es-1",
      afterEsUserId: "es-1",
      actorUserId: "actor",
      source: "portal_clients",
    });
    assert.equal(wrote, false);
    assert.equal(inserts, 0);
  });

  it("writes clear and assign payloads with source metadata", async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const admin = {
      from() {
        return {
          insert: async (row: Record<string, unknown>) => {
            payloads.push(row);
            return { error: null };
          },
        };
      },
    };

    assert.equal(
      await recordEsAssignmentChangedEvent(admin as never, {
        clientId: "c1",
        beforeEsUserId: "es-old",
        afterEsUserId: null,
        actorUserId: "actor-1",
        source: "hospitality_client_es",
      }),
      true
    );
    assert.equal(
      await recordEsAssignmentChangedEvent(admin as never, {
        clientId: "c1",
        beforeEsUserId: null,
        afterEsUserId: "es-new",
        actorUserId: "actor-1",
        source: "client_create",
      }),
      true
    );

    assert.equal(payloads.length, 2);
    assert.equal(payloads[0]?.event_type, "es_assignment_changed");
    assert.equal(payloads[0]?.from_value, "es-old");
    assert.equal(payloads[0]?.to_value, null);
    assert.deepEqual(payloads[0]?.metadata, { source: "hospitality_client_es" });
    assert.equal(payloads[1]?.from_value, null);
    assert.equal(payloads[1]?.to_value, "es-new");
    assert.deepEqual(payloads[1]?.metadata, { source: "client_create" });
  });
});
