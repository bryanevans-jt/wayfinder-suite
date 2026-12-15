import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ES_CLIENT_ASSIGNMENT_EVENTS_AUDIT_SELECT,
  kraAssignmentEventTimestamp,
  shouldIgnoreMissingAssignmentHistoryTable,
} from "./portal-data";

describe("es_client_assignment_events audit select", () => {
  it("does not select created_at (column does not exist)", () => {
    assert.equal(
      ES_CLIENT_ASSIGNMENT_EVENTS_AUDIT_SELECT,
      "id, client_id, es_user_id, actor_user_id, source, effective_at"
    );
    assert.equal(/\bcreated_at\b/.test(ES_CLIENT_ASSIGNMENT_EVENTS_AUDIT_SELECT), false);
  });

  it("uses effective_at as the event timestamp", () => {
    assert.equal(
      kraAssignmentEventTimestamp({ effective_at: "2026-11-02T15:00:00.000Z" }),
      "2026-11-02T15:00:00.000Z"
    );
    assert.equal(
      kraAssignmentEventTimestamp({ effective_at: "  " }),
      new Date(0).toISOString()
    );
  });

  it("ignores missing-table errors only, not missing-column errors", () => {
    assert.equal(
      shouldIgnoreMissingAssignmentHistoryTable(
        'relation "public.es_client_assignment_events" does not exist',
        "es_client_assignment_events"
      ),
      true
    );
    assert.equal(
      shouldIgnoreMissingAssignmentHistoryTable(
        "Could not find the table 'public.client_intake_events' in the schema cache",
        "client_intake_events"
      ),
      true
    );
    assert.equal(
      shouldIgnoreMissingAssignmentHistoryTable(
        "column es_client_assignment_events.created_at does not exist",
        "es_client_assignment_events"
      ),
      false
    );
    assert.equal(
      shouldIgnoreMissingAssignmentHistoryTable(
        "Could not find the 'created_at' column of 'es_client_assignment_events' in the schema cache",
        "es_client_assignment_events"
      ),
      false
    );
  });
});
