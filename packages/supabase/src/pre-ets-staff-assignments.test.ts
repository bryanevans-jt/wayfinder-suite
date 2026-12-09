import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  instructorNamesFromAssignmentRows,
  isPreEtsAssignmentPickerRole,
  primaryUserIdFromAssignmentRows,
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
