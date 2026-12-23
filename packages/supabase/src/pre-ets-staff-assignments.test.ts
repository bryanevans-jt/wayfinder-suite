import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  currentPreEtsServiceMonthKey,
  instructorNamesFromAssignmentRows,
  isPreEtsAssignmentPickerRole,
  preEtsAssignmentInstructorPropagateFromMonth,
  preEtsServiceMonthUsesFrozenWorksheetInstructor,
  primaryUserIdFromAssignmentRows,
  resolvePreEtsPipelineInstructorDisplay,
  type PreEtsAssignmentInstructorRow,
} from "./pre-ets-staff-assignments";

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
  const asOf = new Date(2027, 2, 15); // March 2027 local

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

  it("propagates from max(current, Jan 2027)", () => {
    assert.equal(
      preEtsAssignmentInstructorPropagateFromMonth(new Date(2026, 11, 10)),
      "2027-01-01"
    );
    assert.equal(
      preEtsAssignmentInstructorPropagateFromMonth(new Date(2027, 2, 10)),
      "2027-03-01"
    );
    assert.equal(currentPreEtsServiceMonthKey(new Date(2027, 0, 5)), "2027-01-01");
  });
});
