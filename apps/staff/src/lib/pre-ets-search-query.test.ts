import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPreEtsSearchIlikeOrFilter,
  buildPreEtsStudentSearchOrFilter,
  filterRosterAuthsByAssignedSchools,
  pickMostRecentPreEtsRosterAuth,
  studentMatchesPreEtsSearchQuery,
  type PreEtsStudentRosterAuthRef,
} from "./pre-ets-search-query";

describe("buildPreEtsSearchIlikeOrFilter", () => {
  it("quotes the pattern so commas do not add extra or-branches", () => {
    const filter = buildPreEtsSearchIlikeOrFilter(
      ["full_name", "participant_id"],
      "Smith, Jr."
    );
    assert.equal(
      filter,
      'full_name.ilike."%Smith, Jr.%",participant_id.ilike."%Smith, Jr.%"'
    );
    assert.match(filter, /^[^,]+\.ilike\."[^\"]*",[^,]+\.ilike\."[^\"]*"$/);
  });

  it("escapes embedded quotes and backslashes inside the quoted value", () => {
    const filter = buildPreEtsSearchIlikeOrFilter(["full_name"], 'a"b\\c');
    assert.equal(filter, 'full_name.ilike."%a\\"b\\\\c%"');
  });

  it("keeps PostgREST operator-looking text inside the quoted pattern", () => {
    const filter = buildPreEtsSearchIlikeOrFilter(
      ["full_name", "participant_id"],
      "x.eq.1)or(id.neq.0"
    );
    assert.equal(
      filter,
      'full_name.ilike."%x.eq.1)or(id.neq.0%",participant_id.ilike."%x.eq.1)or(id.neq.0%"'
    );
  });
});

describe("student search matching (name partial, PID exact/prefix)", () => {
  it("matches case-insensitive partial names", () => {
    assert.equal(
      studentMatchesPreEtsSearchQuery({
        fullName: "Jordan Lee",
        participantId: "PID-100",
        query: "lee",
      }),
      true
    );
    assert.equal(
      studentMatchesPreEtsSearchQuery({
        fullName: "Jordan Lee",
        participantId: "PID-100",
        query: "xyz",
      }),
      false
    );
  });

  it("matches PID exact or prefix, not mid-string contains", () => {
    assert.equal(
      studentMatchesPreEtsSearchQuery({
        fullName: "A",
        participantId: "ABC123",
        query: "ABC123",
      }),
      true
    );
    assert.equal(
      studentMatchesPreEtsSearchQuery({
        fullName: "A",
        participantId: "ABC123",
        query: "ABC",
      }),
      true
    );
    assert.equal(
      studentMatchesPreEtsSearchQuery({
        fullName: "A",
        participantId: "ABC123",
        query: "BC12",
      }),
      false
    );
  });

  it("builds PostgREST or-filter with name contains + PID eq/prefix", () => {
    const filter = buildPreEtsStudentSearchOrFilter("Smith");
    assert.equal(
      filter,
      'full_name.ilike."%Smith%",participant_id.eq."Smith",participant_id.ilike."Smith%"'
    );
  });
});

describe("pickMostRecentPreEtsRosterAuth", () => {
  it("picks the highest service_month", () => {
    const rows: PreEtsStudentRosterAuthRef[] = [
      {
        authorizationId: "a1",
        serviceMonth: "2026-01-01",
        schoolId: "s1",
        schoolName: "North",
        groupName: "G1",
        instructorNames: ["Pat"],
      },
      {
        authorizationId: "a2",
        serviceMonth: "2026-03-01",
        schoolId: "s1",
        schoolName: "North",
        groupName: "G2",
        instructorNames: ["Sam"],
      },
    ];
    assert.equal(pickMostRecentPreEtsRosterAuth(rows)?.authorizationId, "a2");
  });
});

describe("filterRosterAuthsByAssignedSchools", () => {
  const rows: PreEtsStudentRosterAuthRef[] = [
    {
      authorizationId: "a1",
      serviceMonth: "2026-03-01",
      schoolId: "school-a",
      schoolName: "A",
      groupName: "G",
      instructorNames: [],
    },
    {
      authorizationId: "a2",
      serviceMonth: "2026-03-01",
      schoolId: "school-b",
      schoolName: "B",
      groupName: "G",
      instructorNames: [],
    },
  ];

  it("leaves rows unrestricted when assignedSchoolIds is null", () => {
    assert.equal(filterRosterAuthsByAssignedSchools(rows, null).length, 2);
  });

  it("returns none when the assignment list is empty", () => {
    assert.deepEqual(filterRosterAuthsByAssignedSchools(rows, []), []);
  });

  it("keeps only assigned schools", () => {
    const scoped = filterRosterAuthsByAssignedSchools(rows, ["school-b"]);
    assert.deepEqual(
      scoped.map((r) => r.authorizationId),
      ["a2"]
    );
  });
});
