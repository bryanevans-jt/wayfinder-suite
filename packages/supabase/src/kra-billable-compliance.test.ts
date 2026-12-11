import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assigneesOverlappingMonth,
  lastAssigneeInCalendarMonth,
  type AssignmentEventRow,
} from "./es-client-assignment-events";
import {
  formatPercentOfExpectedHours,
  groupKraRosterSections,
  kraRosterRoleTag,
  KRA_ROSTER_ROLES,
  type KraStaffComplianceRow,
} from "./kra-billable-compliance";
import { expectedBillableMinutesForClients } from "./kra-billable-expected";
import { clientCountsTowardKraExpected } from "./kra-authorization-month-overlap";
import { POSTGREST_DEFAULT_PAGE_SIZE } from "./postgrest-fetch-all";

describe("KRA roster roles", () => {
  it("includes supervisors and directors alongside ES and transition specialists", () => {
    assert.deepEqual([...KRA_ROSTER_ROLES].sort(), [
      "es",
      "supervisor",
      "transition_director",
      "transition_specialist",
      "vocational_director",
    ]);
  });
});

function stubStaffRow(
  partial: Pick<KraStaffComplianceRow, "staffUserId" | "staffName" | "role">
): KraStaffComplianceRow {
  return {
    ...partial,
    inScopeClientCount: 0,
    metCount: 0,
    missedCount: 0,
    complianceLabel: "0 / 0",
    totalBillableMinutes: 0,
    totalBillableHours: "0.0",
    averageBillableHoursPerClient: "0.0",
    expectedBillableMinutes: 0,
    expectedBillableHours: "0.0",
    percentOfExpectedHours: "—",
    legacyBillableMinutes: 0,
    legacyBillableHours: "0.0",
    clients: [],
  };
}

describe("formatPercentOfExpectedHours", () => {
  it("returns whole percent of billable vs expected", () => {
    assert.equal(formatPercentOfExpectedHours(300, 600), "50%");
    assert.equal(formatPercentOfExpectedHours(600, 600), "100%");
    assert.equal(formatPercentOfExpectedHours(900, 600), "150%");
  });

  it("returns an em dash when expected hours are zero", () => {
    assert.equal(formatPercentOfExpectedHours(120, 0), "—");
    assert.equal(formatPercentOfExpectedHours(0, 0), "—");
  });
});

describe("groupKraRosterSections", () => {
  it("orders ES, then TS, then Directors & Supervisors with role tags", () => {
    const sections = groupKraRosterSections([
      stubStaffRow({ staffUserId: "sup", staffName: "Sam Sup", role: "supervisor" }),
      stubStaffRow({ staffUserId: "es1", staffName: "Alex ES", role: "es" }),
      stubStaffRow({
        staffUserId: "td",
        staffName: "Dana TD",
        role: "transition_director",
      }),
      stubStaffRow({
        staffUserId: "ts1",
        staffName: "Taylor TS",
        role: "transition_specialist",
      }),
      stubStaffRow({
        staffUserId: "vd",
        staffName: "Vic VD",
        role: "vocational_director",
      }),
    ]);

    assert.deepEqual(
      sections.map((s) => s.title),
      [
        "Employment Specialists (ES)",
        "Transition Specialists (TS)",
        "Directors & Supervisors",
      ]
    );
    assert.deepEqual(
      sections[0]!.rows.map((r) => r.staffUserId),
      ["es1"]
    );
    assert.deepEqual(
      sections[1]!.rows.map((r) => r.staffUserId),
      ["ts1"]
    );
    assert.deepEqual(
      sections[2]!.rows.map((r) => r.staffUserId),
      ["sup", "td", "vd"]
    );
    assert.equal(kraRosterRoleTag("vocational_director"), "Vocational Director");
    assert.equal(kraRosterRoleTag("transition_director"), "Transition Director");
    assert.equal(kraRosterRoleTag("supervisor"), "Supervisor");
  });
});

describe("KRA expected hours authorization gate", () => {
  it("excludes unauthorized clients from Expected while billed hours stay intact", () => {
    const clients = [
      {
        clientId: "auth-ok",
        thresholdHours: 10,
        kraBillableMinutes: 600,
        countsTowardExpected: clientCountsTowardKraExpected(
          [{ startDate: "2026-11-01", endDate: null }],
          "2026-11"
        ),
      },
      {
        clientId: "no-auth",
        thresholdHours: 10,
        kraBillableMinutes: 300,
        countsTowardExpected: clientCountsTowardKraExpected([], "2026-11"),
      },
    ];

    assert.equal(clients[0]!.countsTowardExpected, true);
    assert.equal(clients[1]!.countsTowardExpected, false);

    const expectedClients = clients.filter((c) => c.countsTowardExpected);
    const expectedMinutes = expectedBillableMinutesForClients(expectedClients);
    assert.equal(expectedMinutes, 600);

    const inScopeBillableMinutes = expectedClients.reduce(
      (s, c) => s + c.kraBillableMinutes,
      0
    );
    assert.equal(inScopeBillableMinutes, 600);
    assert.equal(formatPercentOfExpectedHours(inScopeBillableMinutes, expectedMinutes), "100%");

    // Payroll / billed pool is unchanged — both clients keep their billed minutes.
    const billedMinutes = clients.reduce((s, c) => s + c.kraBillableMinutes, 0);
    assert.equal(billedMinutes, 900);
  });
});

describe("KRA pagination contract", () => {
  it("documents PostgREST page size so KRA fetchAll loops must exceed 1000 rows", () => {
    assert.equal(POSTGREST_DEFAULT_PAGE_SIZE, 1000);
  });
});

describe("KRA assignment month helpers", () => {
  const events: AssignmentEventRow[] = [
    {
      client_id: "c1",
      es_user_id: "es-a",
      effective_at: "2026-01-05T12:00:00.000Z",
    },
    {
      client_id: "c1",
      es_user_id: "es-b",
      effective_at: "2026-01-16T12:00:00.000Z",
    },
  ];

  it("includes both assignees when handoff is mid-month", () => {
    const ids = assigneesOverlappingMonth(events, "2026-01");
    assert.deepEqual(new Set(ids), new Set(["es-a", "es-b"]));
  });

  it("last assignee in month is the latest event on or before month end", () => {
    assert.equal(lastAssigneeInCalendarMonth(events, "2026-01"), "es-b");
  });

  it("single assignee all month", () => {
    const onlyA: AssignmentEventRow[] = [
      {
        client_id: "c1",
        es_user_id: "es-a",
        effective_at: "2025-12-01T00:00:00.000Z",
      },
    ];
    assert.deepEqual(assigneesOverlappingMonth(onlyA, "2026-01"), ["es-a"]);
    assert.equal(lastAssigneeInCalendarMonth(onlyA, "2026-01"), "es-a");
  });
});
