import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  instructorNamesFromAssignmentRows,
  type PreEtsAssignmentInstructorRow,
} from "@wayfinder/supabase/pre-ets-staff-assignments";
import type { PreEtsStudentRosterAuthRef } from "./pre-ets-search-query";

/** Mirrors search route: attach Assignments-tab names onto roster refs by school_id. */
function attachAssignmentInstructors(
  refs: PreEtsStudentRosterAuthRef[],
  assignmentRows: PreEtsAssignmentInstructorRow[]
): PreEtsStudentRosterAuthRef[] {
  const bySchool = new Map<string, PreEtsAssignmentInstructorRow[]>();
  for (const row of assignmentRows) {
    const list = bySchool.get(row.schoolId) ?? [];
    list.push(row);
    bySchool.set(row.schoolId, list);
  }
  return refs.map((ref) => ({
    ...ref,
    instructorNames: ref.schoolId
      ? instructorNamesFromAssignmentRows(bySchool.get(ref.schoolId) ?? [])
      : [],
  }));
}

describe("Pre-ETS search instructor names from school assignments", () => {
  it("uses staff school assignments instead of worksheet instructor_name", () => {
    const refs: PreEtsStudentRosterAuthRef[] = [
      {
        authorizationId: "a1",
        serviceMonth: "2026-03-01",
        schoolId: "school-a",
        schoolName: "Alpha High",
        groupName: "Group 1",
        instructorNames: ["WRONG FROM SPREADSHEET"],
      },
      {
        authorizationId: "a2",
        serviceMonth: "2026-03-01",
        schoolId: "school-b",
        schoolName: "Beta High",
        groupName: "Group 2",
        instructorNames: ["Also wrong"],
      },
    ];

    const assignments: PreEtsAssignmentInstructorRow[] = [
      {
        schoolId: "school-a",
        userId: "u1",
        assignmentRole: "primary",
        fullName: "Jordan Assigned",
      },
      {
        schoolId: "school-b",
        userId: "u2",
        assignmentRole: "primary",
        fullName: "Casey Assigned",
      },
    ];

    const attached = attachAssignmentInstructors(refs, assignments);
    assert.deepEqual(attached[0]?.instructorNames, ["Jordan Assigned"]);
    assert.deepEqual(attached[1]?.instructorNames, ["Casey Assigned"]);
  });

  it("leaves instructor names empty when the school has no assignment", () => {
    const refs: PreEtsStudentRosterAuthRef[] = [
      {
        authorizationId: "a1",
        serviceMonth: "2026-03-01",
        schoolId: "school-a",
        schoolName: "Alpha High",
        groupName: "Group 1",
        instructorNames: ["Spreadsheet Name"],
      },
    ];
    const attached = attachAssignmentInstructors(refs, []);
    assert.deepEqual(attached[0]?.instructorNames, []);
  });
});
