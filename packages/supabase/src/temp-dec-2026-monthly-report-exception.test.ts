import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AssignmentEventRow } from "./es-client-assignment-events";
import {
  isTempDec2026MonthlyReportExceptionActive,
  isTempDec2026MonthlyReportMonth,
  TEMP_DEC_2026_MONTHLY_REPORT_EXCEPTION,
  tempDec2026MonthlyReportExceptionAllowsAccess,
  tempDec2026MonthlyReportExceptionExpiresAtUtc,
  tempDec2026ReportMonthInstantBounds,
  userIdWasAssignedDuringTempDec2026Month,
} from "./temp-dec-2026-monthly-report-exception";
import { nyLocalToUtc } from "./staff-time-clock-shared";

const formerAssignee = "es-former";
const neverAssigned = "es-never";
const currentAssignee = "es-current";

/** Former assignee covered Dec 2026, then reassigned late December. */
const reassignedLateDecember: AssignmentEventRow[] = [
  {
    client_id: "client-1",
    es_user_id: formerAssignee,
    effective_at: "2026-11-01T15:00:00.000Z",
  },
  {
    client_id: "client-1",
    es_user_id: currentAssignee,
    // Afternoon ET on Dec 28 2026.
    effective_at: nyLocalToUtc(2026, 12, 28, 14, 0, 0).toISOString(),
  },
];

describe("TEMP_DEC_2026_MONTHLY_REPORT_EXCEPTION constants", () => {
  it("pins the report month and Eastern cutoff in one named constant", () => {
    assert.equal(TEMP_DEC_2026_MONTHLY_REPORT_EXCEPTION.reportMonth, "2026-12");
    assert.equal(
      TEMP_DEC_2026_MONTHLY_REPORT_EXCEPTION.expiresAtEastern,
      "2027-01-31T23:59:59"
    );
  });

  it("expiresAtUtc matches America/New_York wall time on the cutoff", () => {
    const expires = tempDec2026MonthlyReportExceptionExpiresAtUtc();
    assert.equal(expires.toISOString(), nyLocalToUtc(2027, 1, 31, 23, 59, 59).toISOString());
  });
});

describe("isTempDec2026MonthlyReportExceptionActive", () => {
  it("is active inside the window (during December filing and through Jan 31 ET)", () => {
    assert.equal(
      isTempDec2026MonthlyReportExceptionActive(nyLocalToUtc(2026, 12, 30, 12, 0, 0)),
      true
    );
    assert.equal(
      isTempDec2026MonthlyReportExceptionActive(nyLocalToUtc(2027, 1, 15, 9, 0, 0)),
      true
    );
    assert.equal(
      isTempDec2026MonthlyReportExceptionActive(nyLocalToUtc(2027, 1, 31, 23, 59, 59)),
      true
    );
  });

  it("turns off automatically after the cutoff", () => {
    assert.equal(
      isTempDec2026MonthlyReportExceptionActive(nyLocalToUtc(2027, 2, 1, 0, 0, 0)),
      false
    );
  });
});

describe("isTempDec2026MonthlyReportMonth", () => {
  it("matches only December 2026", () => {
    assert.equal(isTempDec2026MonthlyReportMonth("2026-12"), true);
    assert.equal(isTempDec2026MonthlyReportMonth("2026-12-01"), true);
    assert.equal(isTempDec2026MonthlyReportMonth("2026-11"), false);
    assert.equal(isTempDec2026MonthlyReportMonth("2027-01"), false);
    assert.equal(isTempDec2026MonthlyReportMonth(null), false);
  });
});

describe("userIdWasAssignedDuringTempDec2026Month (Eastern)", () => {
  it("includes anyone assigned at any point during December 2026 ET", () => {
    assert.equal(
      userIdWasAssignedDuringTempDec2026Month(reassignedLateDecember, formerAssignee),
      true
    );
    assert.equal(
      userIdWasAssignedDuringTempDec2026Month(reassignedLateDecember, currentAssignee),
      true
    );
  });

  it("excludes users never assigned to the client", () => {
    assert.equal(
      userIdWasAssignedDuringTempDec2026Month(reassignedLateDecember, neverAssigned),
      false
    );
  });

  it("uses America/New_York month bounds (not UTC calendar edges alone)", () => {
    const { startMs, endMs } = tempDec2026ReportMonthInstantBounds();
    assert.equal(startMs, nyLocalToUtc(2026, 12, 1, 0, 0, 0).getTime());
    assert.equal(endMs, nyLocalToUtc(2027, 1, 1, 0, 0, 0).getTime() - 1);

    // Assigned only after Dec ends in ET → not overlapping December.
    const afterDec: AssignmentEventRow[] = [
      {
        client_id: "client-1",
        es_user_id: formerAssignee,
        effective_at: nyLocalToUtc(2027, 1, 1, 0, 0, 0).toISOString(),
      },
    ];
    assert.equal(userIdWasAssignedDuringTempDec2026Month(afterDec, formerAssignee), false);
  });
});

describe("tempDec2026MonthlyReportExceptionAllowsAccess", () => {
  const insideWindow = nyLocalToUtc(2027, 1, 10, 12, 0, 0);
  const afterCutoff = nyLocalToUtc(2027, 2, 1, 0, 0, 0);

  it("allows a December-history assignee for December 2026 while inside the window", () => {
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: insideWindow,
        reportMonth: "2026-12",
        userId: formerAssignee,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      true
    );
  });

  it("denies after the cutoff even for December 2026", () => {
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: afterCutoff,
        reportMonth: "2026-12",
        userId: formerAssignee,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      false
    );
  });

  it("denies another month for a December-history assignee", () => {
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: insideWindow,
        reportMonth: "2026-11",
        userId: formerAssignee,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      false
    );
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: insideWindow,
        reportMonth: "2027-01",
        userId: formerAssignee,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      false
    );
  });

  it("denies a never-assigned user for December 2026", () => {
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: insideWindow,
        reportMonth: "2026-12",
        userId: neverAssigned,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      false
    );
  });

  it("allows picker access without a month only while the window is open", () => {
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: insideWindow,
        allowWithoutReportMonth: true,
        userId: formerAssignee,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      true
    );
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: afterCutoff,
        allowWithoutReportMonth: true,
        userId: formerAssignee,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      false
    );
    assert.equal(
      tempDec2026MonthlyReportExceptionAllowsAccess({
        now: insideWindow,
        allowWithoutReportMonth: false,
        userId: formerAssignee,
        assignmentEventsForClient: reassignedLateDecember,
      }),
      false
    );
  });
});
