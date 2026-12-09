import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ARCHIVED_CLIENT_ADD_AUTHORIZATION_MESSAGE,
  DIFFERENT_SERVICE_ADD_AUTHORIZATION_MESSAGE,
  authorizationForDate,
  authorizationForServiceMonth,
  clientMayReceiveAuthorizationRenewal,
  resolveAuthorizationNumberForReport,
  type ClientAuthorizationRow,
} from "./client-authorizations";
import {
  clientHasLaterOrFutureAuthorization,
  selectAuthorizationsForAutoComplete,
  serviceCompleteBadgeLabel,
} from "./authorization-completion";
import { evaluateClientContactLogLock } from "./client-authorization-lock";

function row(
  partial: Partial<ClientAuthorizationRow> &
    Pick<ClientAuthorizationRow, "id" | "start_date" | "authorization_number">
): ClientAuthorizationRow {
  return {
    client_id: "c1",
    service_id: "s1",
    end_date: null,
    authorized_hours: null,
    notes: null,
    created_at: `${partial.start_date}T00:00:00Z`,
    ...partial,
  };
}

describe("clientMayReceiveAuthorizationRenewal", () => {
  it("rejects archived and pending-archive clients", () => {
    const archived = clientMayReceiveAuthorizationRenewal({
      archivedAt: "2020-01-01T00:00:00.000Z",
      currentServiceId: "s1",
      requestedServiceId: "s1",
    });
    assert.equal(archived.ok, false);
    if (!archived.ok) {
      assert.equal(archived.error, ARCHIVED_CLIENT_ADD_AUTHORIZATION_MESSAGE);
    }

    const pending = clientMayReceiveAuthorizationRenewal({
      archivedAt: "2099-01-01T00:00:00.000Z",
      currentServiceId: "s1",
      requestedServiceId: "s1",
    });
    assert.equal(pending.ok, false);
  });

  it("rejects a different service than current_service_id", () => {
    const result = clientMayReceiveAuthorizationRenewal({
      archivedAt: null,
      currentServiceId: "s-ijp",
      requestedServiceId: "s-wrt",
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error, DIFFERENT_SERVICE_ADD_AUTHORIZATION_MESSAGE);
    }
  });

  it("allows renewals on the same active service", () => {
    assert.deepEqual(
      clientMayReceiveAuthorizationRenewal({
        archivedAt: null,
        currentServiceId: "s1",
        requestedServiceId: "s1",
      }),
      { ok: true }
    );
  });
});

describe("authorizationForDate / authorizationForServiceMonth", () => {
  const older = row({
    id: "a1",
    authorization_number: "AUTH-OLD",
    start_date: "2026-01-01",
    end_date: "2026-03-31",
  });
  const newer = row({
    id: "a2",
    authorization_number: "AUTH-NEW",
    start_date: "2026-04-01",
    end_date: "2026-06-30",
  });

  it("picks the covering period and prefers later start on overlap", () => {
    assert.equal(authorizationForDate([older, newer], "2026-02-15")?.authorization_number, "AUTH-OLD");
    assert.equal(authorizationForDate([older, newer], "2026-05-01")?.authorization_number, "AUTH-NEW");
    assert.equal(authorizationForDate([older, newer], "2026-07-01"), null);

    const overlapOld = row({
      id: "o1",
      authorization_number: "O1",
      start_date: "2026-01-01",
      end_date: "2026-06-30",
    });
    const overlapNew = row({
      id: "o2",
      authorization_number: "O2",
      start_date: "2026-03-01",
      end_date: "2026-12-31",
    });
    assert.equal(
      authorizationForDate([overlapOld, overlapNew], "2026-04-01")?.authorization_number,
      "O2"
    );
  });

  it("resolves service-month midpoints and falls back to episode/client", () => {
    assert.equal(
      authorizationForServiceMonth([older, newer], "2026-05")?.authorization_number,
      "AUTH-NEW"
    );
    assert.equal(
      resolveAuthorizationNumberForReport({
        historyRows: [older, newer],
        serviceMonth: "2026-02",
        episodeAuthorizationNumber: "EPISODE",
        clientAuthorizationNumber: "CLIENT",
      }),
      "AUTH-OLD"
    );
    assert.equal(
      resolveAuthorizationNumberForReport({
        historyRows: [],
        serviceMonth: "2026-02",
        episodeAuthorizationNumber: "EPISODE",
        clientAuthorizationNumber: "CLIENT",
      }),
      "EPISODE"
    );
    assert.equal(
      resolveAuthorizationNumberForReport({
        historyRows: [],
        serviceDateYmd: "2026-02-01",
        episodeAuthorizationNumber: null,
        clientAuthorizationNumber: "CLIENT",
      }),
      "CLIENT"
    );
  });
});

describe("multi-authorization pause / complete / auto-complete", () => {
  const service = "Individual Job Placement (GA)";

  it("unlocks contact-log pause when a renewal covers today", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [
        { startDate: "2026-01-01", endDate: "2026-06-30" },
        { startDate: "2026-07-01", endDate: "2026-12-31" },
      ],
      serviceName: service,
      todayYmd: "2026-08-15",
    });
    assert.equal(lock.locked, false);
  });

  it("keeps Service complete badge on the completed current row only", () => {
    assert.equal(serviceCompleteBadgeLabel(true), "Service complete");
    assert.equal(serviceCompleteBadgeLabel(false), null);
  });

  it("does not auto-complete an ended auth when a later renewal exists", () => {
    const ended = {
      id: "a1",
      client_id: "c1",
      authorization_number: "N-1",
      service_id: "s1",
      start_date: "2026-01-01",
      end_date: "2026-01-31",
      authorized_hours: 40,
      notes: null,
      created_at: "2026-01-01T00:00:00Z",
      completed_at: null,
      completed_by: null,
      completion_source: null,
    };
    const renewal = {
      ...ended,
      id: "a2",
      start_date: "2026-02-01",
      end_date: "2026-06-30",
      authorization_number: "N-2",
    };
    assert.equal(
      clientHasLaterOrFutureAuthorization({
        candidate: ended,
        all: [ended, renewal],
        todayYmd: "2026-03-01",
      }),
      true
    );
    assert.equal(
      selectAuthorizationsForAutoComplete({
        rows: [ended, renewal],
        todayYmd: "2026-03-20",
      }).length,
      0
    );
  });
});
