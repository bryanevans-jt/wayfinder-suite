import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  esTimeEntriesToGvraSeTimesheetEntries,
  gvraSeDatesOfServiceFromMonthKey,
  gvraSeDisplayServiceTimes,
  shouldLoadClientScopedMonthEntriesForGvraSePdf,
} from "./gvra-se-timesheet-pdf";
import type { EsTimeEntryRow } from "@/lib/es-time-data";

function minimalEntry(
  overrides: Partial<EsTimeEntryRow> & Pick<EsTimeEntryRow, "id">
): EsTimeEntryRow {
  return {
    id: overrides.id,
    es_user_id: "es-1",
    client_id: "client-1",
    client_name: "Participant",
    activity_type_id: "act-1",
    activity_code: "VISIT",
    activity_name: "Visit",
    activity_category: "direct",
    counts_toward_client_billable: true,
    service_date: "2027-01-15",
    duration_minutes: 60,
    duration_hours: "1.0",
    client_billable_hours: "1.0",
    service_start_at: null,
    service_end_at: null,
    created_at: null,
    narrative: null,
    linked_source_type: null,
    linked_source_id: null,
    status: "approved",
    flags: {},
    client_present: null,
    delivery_mode: null,
    service_episode_id: null,
    service_id: null,
    service_name: "Traditional Supported Employment (GA)",
    ...overrides,
  };
}

describe("gvraSeDatesOfServiceFromMonthKey", () => {
  it("formats a calendar month as MM/DD/YYYY - MM/DD/YYYY", () => {
    assert.equal(gvraSeDatesOfServiceFromMonthKey("2027-01"), "01/01/2027 - 01/31/2027");
    assert.equal(gvraSeDatesOfServiceFromMonthKey("2027-02"), "02/01/2027 - 02/28/2027");
  });

  it("returns empty for invalid month keys", () => {
    assert.equal(gvraSeDatesOfServiceFromMonthKey(""), "");
    assert.equal(gvraSeDatesOfServiceFromMonthKey("not-a-month"), "");
  });
});

describe("gvraSeDisplayServiceTimes", () => {
  it("uses blank times instead of em dashes when clock times are missing", () => {
    const blank = gvraSeDisplayServiceTimes({
      service_start_at: null,
      service_end_at: null,
      created_at: null,
      duration_minutes: 30,
    });
    assert.equal(blank.start, null);
    assert.equal(blank.end, null);
  });

  it("formats explicit start and end times", () => {
    const times = gvraSeDisplayServiceTimes({
      service_start_at: "2027-01-15T14:00:00.000Z",
      service_end_at: "2027-01-15T15:00:00.000Z",
      duration_minutes: 60,
    });
    assert.ok(times.start);
    assert.ok(times.end);
    assert.notEqual(times.start, "—");
    assert.notEqual(times.end, "—");
  });
});

describe("esTimeEntriesToGvraSeTimesheetEntries", () => {
  it("does not pass em dashes into PDF rows when times are missing", () => {
    const rows = esTimeEntriesToGvraSeTimesheetEntries([
      minimalEntry({
        id: "e1",
        service_start_at: null,
        service_end_at: null,
        created_at: null,
      }),
    ]);
    assert.equal(rows[0]?.startTime, null);
    assert.equal(rows[0]?.endTime, null);
  });
});

describe("shouldLoadClientScopedMonthEntriesForGvraSePdf", () => {
  it("enables client-scoped loading for Traditional SE in 2027+ when a client is requested", () => {
    assert.equal(
      shouldLoadClientScopedMonthEntriesForGvraSePdf({
        clientId: "client-1",
        serviceName: "Traditional Supported Employment (GA)",
        monthKey: "2027-01",
      }),
      true
    );
  });

  it("keeps ES-scoped loading for pre-2027 months or non-SE services", () => {
    assert.equal(
      shouldLoadClientScopedMonthEntriesForGvraSePdf({
        clientId: "client-1",
        serviceName: "Traditional Supported Employment (GA)",
        monthKey: "2026-12",
      }),
      false
    );
    assert.equal(
      shouldLoadClientScopedMonthEntriesForGvraSePdf({
        clientId: "client-1",
        serviceName: "Work Readiness Training",
        monthKey: "2027-01",
      }),
      false
    );
    assert.equal(
      shouldLoadClientScopedMonthEntriesForGvraSePdf({
        clientId: "",
        serviceName: "Traditional Supported Employment (GA)",
        monthKey: "2027-01",
      }),
      false
    );
  });
});