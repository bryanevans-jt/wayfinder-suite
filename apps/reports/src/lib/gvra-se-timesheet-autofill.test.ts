import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeSeTimesheetTotals,
  gvraSeDatesOfServiceFromMonthKey,
  gvraSeDisplayServiceTimes,
  sourceEntriesToReviewRows,
} from "./gvra-se-timesheet-autofill";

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
});

describe("sourceEntriesToReviewRows", () => {
  it("does not pass em dashes into review rows when times are missing", () => {
    const rows = sourceEntriesToReviewRows([
      {
        service_date: "2027-01-15",
        duration_minutes: 60,
        service_start_at: null,
        service_end_at: null,
        created_at: null,
      },
    ]);
    assert.equal(rows[0]?.startTime, "");
    assert.equal(rows[0]?.endTime, "");
  });
});

describe("computeSeTimesheetTotals", () => {
  it("sums direct, indirect, and grand totals from row minutes", () => {
    const totals = computeSeTimesheetTotals([
      { durationMinutes: 60, isDirect: true },
      { durationMinutes: 30, isDirect: false },
      { durationMinutes: 15, isDirect: null },
    ]);
    assert.equal(totals.directMinutes, 60);
    assert.equal(totals.indirectMinutes, 30);
    assert.equal(totals.grandMinutes, 105);
    assert.equal(totals.directHours, "1");
    assert.equal(totals.indirectHours, "0.5");
    assert.equal(totals.grandTotalHours, "1.75");
  });
});