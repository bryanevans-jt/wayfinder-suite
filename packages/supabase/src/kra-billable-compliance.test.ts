import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assigneesOverlappingMonth,
  kraExpectationAssigneeUserId,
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
import {
  expectedBillableMinutesForClients,
  kraVsPayrollMinutesForExpectationHolder,
} from "./kra-billable-expected";
import { clientCountsTowardKraExpected } from "./kra-authorization-month-overlap";
import { POSTGREST_DEFAULT_PAGE_SIZE } from "./postgrest-fetch-all";
import { sumBillableMinutesFromTimeEntryRows } from "./client-billable";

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

  it("still detects both overlapping assignees for history, but expectation is end-of-month only", () => {
    const ids = assigneesOverlappingMonth(events, "2026-01");
    assert.deepEqual(new Set(ids), new Set(["es-a", "es-b"]));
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

describe("kraExpectationAssigneeUserId", () => {
  it("current month: only the live assignee gets the expectation after mid-month reassign", () => {
    assert.equal(
      kraExpectationAssigneeUserId({
        monthKey: "2026-12",
        currentMonthKey: "2026-12",
        lastAssigneeInMonthUserId: "ts-holder",
        liveAssigneeUserId: "director-holder",
      }),
      "director-holder"
    );
    assert.equal(
      kraExpectationAssigneeUserId({
        monthKey: "2026-12",
        currentMonthKey: "2026-12",
        lastAssigneeInMonthUserId: "ts-holder",
        liveAssigneeUserId: "ts-holder",
      }),
      "ts-holder"
    );
  });

  it("current month: unassigned client credits nobody", () => {
    assert.equal(
      kraExpectationAssigneeUserId({
        monthKey: "2026-12",
        currentMonthKey: "2026-12",
        lastAssigneeInMonthUserId: "former-holder",
        liveAssigneeUserId: null,
      }),
      null
    );
  });

  it("past month: uses end-of-month assignee, not today's live assignee", () => {
    assert.equal(
      kraExpectationAssigneeUserId({
        monthKey: "2026-11",
        currentMonthKey: "2026-12",
        lastAssigneeInMonthUserId: "nov-holder",
        liveAssigneeUserId: "dec-holder",
      }),
      "nov-holder"
    );
  });

  it("directors and supervisors can be the expectation holder", () => {
    assert.equal(
      kraExpectationAssigneeUserId({
        monthKey: "2026-12",
        currentMonthKey: "2026-12",
        lastAssigneeInMonthUserId: "vocational-director",
        liveAssigneeUserId: "vocational-director",
      }),
      "vocational-director"
    );
  });
});

describe("mid-month reassignment KRA vs payroll", () => {
  it("reassigned client counts only for current holder; KRA includes others; payroll self-only", () => {
    const monthKey = "2026-12";
    const currentMonthKey = "2026-12";
    const priorSpecialist = "ts-prior";
    const currentHolder = "director-now";
    const thresholdHours = 10;

    // Client A: assigned to prior from Dec 1, reassigned to holder on Dec 8.
    // Prior logged 0h; another specialist logged 0h on A; holder has four other clients at 10h.
    const clientAHolder = kraExpectationAssigneeUserId({
      monthKey,
      currentMonthKey,
      lastAssigneeInMonthUserId: currentHolder,
      liveAssigneeUserId: currentHolder,
    });
    assert.equal(clientAHolder, currentHolder);
    assert.notEqual(
      kraExpectationAssigneeUserId({
        monthKey,
        currentMonthKey,
        lastAssigneeInMonthUserId: currentHolder,
        liveAssigneeUserId: currentHolder,
      }),
      priorSpecialist
    );

    const clientATotalMinutes = 0;
    const clientAHolderSelf = 0;
    const clientASplit = kraVsPayrollMinutesForExpectationHolder({
      clientMonthTotalMinutes: clientATotalMinutes,
      holderSelfMinutes: clientAHolderSelf,
      successorInheritsClientMonthHours: true,
    });

    // Holder's other four clients: 10h each, all self-logged.
    const otherClients = [600, 600, 600, 600];
    const holderKraClients = [
      { thresholdHours, kraBillableMinutes: clientASplit.kraMinutes, countsTowardExpected: true },
      ...otherClients.map((mins) => ({
        thresholdHours,
        kraBillableMinutes: mins,
        countsTowardExpected: true,
      })),
    ];

    const priorKraClients: typeof holderKraClients = []; // prior no longer holds client A

    assert.equal(holderKraClients.length, 5);
    assert.equal(priorKraClients.length, 0);
    assert.equal(expectedBillableMinutesForClients(holderKraClients), 5 * 600);
    assert.equal(expectedBillableMinutesForClients(priorKraClients), 0);

    const holderKraTotal = holderKraClients.reduce((s, c) => s + c.kraBillableMinutes, 0);
    assert.equal(holderKraTotal, 2400);
    assert.equal(formatPercentOfExpectedHours(holderKraTotal, 5 * 600), "80%");

    // Hours billed by a prior specialist on a different client the holder now owns:
    // KRA total includes them; payroll for the holder does not.
    const handedOffWithPriorHours = kraVsPayrollMinutesForExpectationHolder({
      clientMonthTotalMinutes: 180, // prior logged 3h before handoff
      holderSelfMinutes: 0,
      successorInheritsClientMonthHours: true,
    });
    assert.equal(handedOffWithPriorHours.kraMinutes, 180);
    assert.equal(handedOffWithPriorHours.payrollSelfMinutes, 0);

    // Payroll org actuals: sum by time-entry author only (unchanged).
    const priorEntry = {
      duration_minutes: 180,
      flags: {},
      service_activity_types: { code: "JT-ACT-010", counts_toward_client_billable: true },
    };
    const holderEntry = {
      duration_minutes: 600,
      flags: {},
      service_activity_types: { code: "JT-ACT-010", counts_toward_client_billable: true },
    };
    const payrollByAuthor = new Map<string, number>();
    payrollByAuthor.set(
      priorSpecialist,
      sumBillableMinutesFromTimeEntryRows([priorEntry])
    );
    payrollByAuthor.set(
      currentHolder,
      sumBillableMinutesFromTimeEntryRows([holderEntry])
    );
    assert.equal(payrollByAuthor.get(priorSpecialist), 180);
    assert.equal(payrollByAuthor.get(currentHolder), 600);
    // Holder's payroll does not absorb the prior specialist's 180 minutes.
    assert.notEqual(
      payrollByAuthor.get(currentHolder),
      handedOffWithPriorHours.kraMinutes + 600
    );
  });
});
