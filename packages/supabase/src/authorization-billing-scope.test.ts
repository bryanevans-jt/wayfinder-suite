import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  authorizationForDate,
  resolveAuthorizationNumberForReport,
  type ClientAuthorizationRow,
} from "./client-authorizations";

/**
 * Billing/exports resolve auth numbers and hours by the *current* client_id's
 * authorization history only. Archived prior enrollments keep their own rows and
 * must not contribute to the new enrollment's VPR / VSR / IJP stamps.
 */
describe("authorization report scope stays on one client_id", () => {
  const currentHistory: ClientAuthorizationRow[] = [
    {
      id: "auth-wrt",
      client_id: "client-wrt",
      authorization_number: "WRT-100",
      service_id: "s-wrt",
      start_date: "2026-07-01",
      end_date: "2026-12-31",
      authorized_hours: 40,
      notes: null,
      created_at: "2026-07-01T00:00:00Z",
    },
  ];
  const archivedHistory: ClientAuthorizationRow[] = [
    {
      id: "auth-jc",
      client_id: "client-jc",
      authorization_number: "JC-1",
      service_id: "s-jc",
      start_date: "2025-01-01",
      end_date: "2025-06-30",
      authorized_hours: 20,
      notes: null,
      created_at: "2025-01-01T00:00:00Z",
    },
  ];

  it("does not pull archived enrollment auth numbers into the new client's report stamp", () => {
    const forCurrent = resolveAuthorizationNumberForReport({
      historyRows: currentHistory,
      serviceDateYmd: "2026-08-15",
      episodeAuthorizationNumber: "EPISODE-WRT",
      clientAuthorizationNumber: "CLIENT-WRT",
    });
    assert.equal(forCurrent, "WRT-100");

    // Even if someone mistakenly concatenated archived rows, authorizationForDate
    // on the current client's month still prefers the covering current period.
    const mixed = [...archivedHistory, ...currentHistory];
    assert.equal(authorizationForDate(mixed, "2026-08-15")?.client_id, "client-wrt");
    assert.equal(authorizationForDate(mixed, "2025-03-01")?.client_id, "client-jc");
  });
});
