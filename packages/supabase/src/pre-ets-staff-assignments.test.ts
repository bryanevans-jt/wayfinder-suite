import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  currentPreEtsServiceMonthKey,
  instructorNamesFromAssignmentRows,
  isPreEtsAssignmentPickerRole,
  mayRewritePreEtsProgramGroupInstructorName,
  preEtsAssignmentInstructorPropagateFromMonth,
  preEtsProgramGroupInstructorRecordIsFrozen,
  preEtsServiceMonthUsesFrozenWorksheetInstructor,
  primaryUserIdFromAssignmentRows,
  resolvePreEtsPipelineInstructorDisplay,
  type PreEtsAssignmentInstructorRow,
} from "./pre-ets-staff-assignments";
import { nyLocalToUtc } from "./staff-time-clock-shared";

describe("instructorNamesFromAssignmentRows", () => {
  const rows: PreEtsAssignmentInstructorRow[] = [
    {
      schoolId: "s1",
      userId: "u-co",
      assignmentRole: "co_instructor",
      fullName: "Co Instructor",
    },
    {
      schoolId: "s1",
      userId: "u-primary",
      assignmentRole: "primary",
      fullName: "Primary Person",
    },
    {
      schoolId: "s1",
      userId: "u-sup",
      assignmentRole: "supervisor",
      fullName: "Super Visor",
    },
    {
      schoolId: "s1",
      userId: "u-primary",
      assignmentRole: "supervisor",
      fullName: "Primary Person",
    },
  ];

  it("orders primary before co before supervisor and dedupes by user", () => {
    assert.deepEqual(instructorNamesFromAssignmentRows(rows), [
      "Primary Person",
      "Co Instructor",
      "Super Visor",
    ]);
  });

  it("skips blank names", () => {
    assert.deepEqual(
      instructorNamesFromAssignmentRows([
        {
          schoolId: "s1",
          userId: "u1",
          assignmentRole: "primary",
          fullName: "  ",
        },
        {
          schoolId: "s1",
          userId: "u2",
          assignmentRole: "primary",
          fullName: "Alex",
        },
      ]),
      ["Alex"]
    );
  });
});

describe("primaryUserIdFromAssignmentRows", () => {
  it("returns the primary assignment user id", () => {
    assert.equal(
      primaryUserIdFromAssignmentRows([
        {
          schoolId: "s1",
          userId: "u-co",
          assignmentRole: "co_instructor",
          fullName: "Co",
        },
        {
          schoolId: "s1",
          userId: "u-primary",
          assignmentRole: "primary",
          fullName: "Pat",
        },
      ]),
      "u-primary"
    );
  });

  it("returns null when no primary is assigned", () => {
    assert.equal(
      primaryUserIdFromAssignmentRows([
        {
          schoolId: "s1",
          userId: "u-co",
          assignmentRole: "co_instructor",
          fullName: "Co",
        },
      ]),
      null
    );
  });
});

describe("isPreEtsAssignmentPickerRole", () => {
  it("allows TS, instructor, and supervisor", () => {
    assert.equal(isPreEtsAssignmentPickerRole("transition_specialist"), true);
    assert.equal(isPreEtsAssignmentPickerRole("instructor"), true);
    assert.equal(isPreEtsAssignmentPickerRole("supervisor"), true);
  });

  it("rejects ES and admin roles", () => {
    assert.equal(isPreEtsAssignmentPickerRole("es"), false);
    assert.equal(isPreEtsAssignmentPickerRole("admin"), false);
  });
});

describe("resolvePreEtsPipelineInstructorDisplay", () => {
  const asOf = nyLocalToUtc(2027, 3, 15, 12, 0, 0); // March 15, 2027 noon ET

  it("keeps frozen worksheet text for Oct–Dec 2026 including blanks", () => {
    assert.equal(
      resolvePreEtsPipelineInstructorDisplay({
        serviceMonth: "2026-10-01",
        storedInstructorName: "Sheet Name",
        assignmentInstructorName: "Assignment Name",
        asOf,
      }),
      "Sheet Name"
    );
    assert.equal(
      resolvePreEtsPipelineInstructorDisplay({
        serviceMonth: "2026-12",
        storedInstructorName: null,
        assignmentInstructorName: "Assignment Name",
        asOf,
      }),
      null
    );
  });

  it("uses Assignments for current/future Jan 2027+ months", () => {
    assert.equal(
      resolvePreEtsPipelineInstructorDisplay({
        serviceMonth: "2027-03-01",
        storedInstructorName: "Old Snapshot",
        assignmentInstructorName: "Live Assignment",
        asOf,
      }),
      "Live Assignment"
    );
    assert.equal(
      resolvePreEtsPipelineInstructorDisplay({
        serviceMonth: "2027-04-01",
        storedInstructorName: "Old Snapshot",
        assignmentInstructorName: null,
        asOf,
      }),
      null
    );
  });

  it("uses stored snapshot for past Jan 2027+ months", () => {
    assert.equal(
      resolvePreEtsPipelineInstructorDisplay({
        serviceMonth: "2027-01-01",
        storedInstructorName: "January Snapshot",
        assignmentInstructorName: "Changed Later",
        asOf,
      }),
      "January Snapshot"
    );
  });
});

describe("preEts assignment instructor month helpers", () => {
  it("flags months before Jan 2027 as frozen worksheet months", () => {
    assert.equal(preEtsServiceMonthUsesFrozenWorksheetInstructor("2026-12-01"), true);
    assert.equal(preEtsServiceMonthUsesFrozenWorksheetInstructor("2027-01-01"), false);
  });

  it("uses America/New_York for the current service month key", () => {
    // 11:30pm ET on Jan 31 is still January; early UTC Feb 1 must not flip the month.
    const lateJanEt = nyLocalToUtc(2027, 1, 31, 23, 30, 0);
    assert.equal(currentPreEtsServiceMonthKey(lateJanEt), "2027-01-01");
    assert.equal(
      preEtsAssignmentInstructorPropagateFromMonth(lateJanEt),
      "2027-01-01"
    );

    const earlyFebEt = nyLocalToUtc(2027, 2, 1, 0, 30, 0);
    assert.equal(currentPreEtsServiceMonthKey(earlyFebEt), "2027-02-01");
  });

  it("propagates from max(current ET month, Jan 2027)", () => {
    assert.equal(
      preEtsAssignmentInstructorPropagateFromMonth(nyLocalToUtc(2026, 12, 10, 12, 0, 0)),
      "2027-01-01"
    );
    assert.equal(
      preEtsAssignmentInstructorPropagateFromMonth(nyLocalToUtc(2027, 3, 10, 12, 0, 0)),
      "2027-03-01"
    );
  });
});

describe("past-month instructor_name freeze (Jan 2027+)", () => {
  const marchEt = nyLocalToUtc(2027, 3, 15, 12, 0, 0);

  it("freezes past Jan 2027+ months like Oct–Dec 2026 for rewrites", () => {
    assert.equal(preEtsProgramGroupInstructorRecordIsFrozen("2026-10-01", marchEt), true);
    assert.equal(preEtsProgramGroupInstructorRecordIsFrozen("2026-12-01", marchEt), true);
    assert.equal(preEtsProgramGroupInstructorRecordIsFrozen("2027-01-01", marchEt), true);
    assert.equal(preEtsProgramGroupInstructorRecordIsFrozen("2027-02-01", marchEt), true);
    assert.equal(mayRewritePreEtsProgramGroupInstructorName("2027-01-01", marchEt), false);
  });

  it("allows rewrite only for current and future Jan 2027+ months", () => {
    assert.equal(mayRewritePreEtsProgramGroupInstructorName("2027-03-01", marchEt), true);
    assert.equal(mayRewritePreEtsProgramGroupInstructorName("2027-04-01", marchEt), true);
    assert.equal(preEtsProgramGroupInstructorRecordIsFrozen("2027-03-01", marchEt), false);
  });

  it("blocks re-upload rewrite of a past January-2027-or-later month", () => {
    // Simulates spreadsheet commit/reprocess updating an existing group: past months
    // must not refresh instructor_name from the current Assignments primary.
    const wouldRewriteOnImportUpdate = (serviceMonth: string, asOf: Date) =>
      mayRewritePreEtsProgramGroupInstructorName(serviceMonth, asOf);

    assert.equal(wouldRewriteOnImportUpdate("2027-01-01", marchEt), false);
    assert.equal(wouldRewriteOnImportUpdate("2027-02-01", marchEt), false);
    assert.equal(wouldRewriteOnImportUpdate("2027-03-01", marchEt), true);
  });

  it("blocks assignment/new-school propagation into past months", () => {
    assert.equal(preEtsAssignmentInstructorPropagateFromMonth(marchEt), "2027-03-01");
    // Propagation query is .gte(service_month, fromMonth), so January/February stay intact.
    assert.ok("2027-01-01" < preEtsAssignmentInstructorPropagateFromMonth(marchEt));
    assert.ok("2027-02-01" < preEtsAssignmentInstructorPropagateFromMonth(marchEt));
  });

  it("blocks label-edit rewrite of past-month instructor_name", () => {
    assert.equal(mayRewritePreEtsProgramGroupInstructorName("2027-01-01", marchEt), false);
    assert.equal(mayRewritePreEtsProgramGroupInstructorName("2026-11-01", marchEt), false);
  });
});
