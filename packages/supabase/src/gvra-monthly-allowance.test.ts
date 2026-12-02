import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assigneeIsEligibleForGvraAllowance,
  clientQualifiesForGvraMonthlyAllowance,
  entryIsNonAllowanceBillableService,
  isActiveForGvraAllowance,
  isArchivedForGvraAllowance,
  pickGvraAllowanceAssigneeUserId,
} from "./gvra-monthly-allowance";
import type { AssignmentEventRow } from "./es-client-assignment-events";

describe("assigneeIsEligibleForGvraAllowance", () => {
  it("allows staff roles that receive caseload / payroll credit", () => {
    for (const role of [
      "es",
      "transition_specialist",
      "supervisor",
      "admin",
      "super_admin",
      "accountant",
    ]) {
      assert.equal(assigneeIsEligibleForGvraAllowance(role), true, role);
    }
  });

  it("skips client and other non-staff assignees so grants are not miscredited", () => {
    assert.equal(assigneeIsEligibleForGvraAllowance("client"), false);
    assert.equal(assigneeIsEligibleForGvraAllowance("support"), false);
    assert.equal(assigneeIsEligibleForGvraAllowance(null), false);
    assert.equal(assigneeIsEligibleForGvraAllowance(undefined), false);
    assert.equal(assigneeIsEligibleForGvraAllowance(""), false);
  });
});

describe("gvra monthly allowance eligibility paths", () => {
  const grantTime = new Date("2026-12-01T06:00:00.000Z");

  it("keeps active clients eligible even with no service that month", () => {
    assert.equal(
      clientQualifiesForGvraMonthlyAllowance({
        archivedAt: null,
        hasNonAllowanceBillableServiceInMonth: false,
        grantTime,
      }),
      true
    );
    assert.equal(isActiveForGvraAllowance(null), true);
  });

  it("grants archived clients only when they had billable non-allowance service in the month", () => {
    const archivedAt = "2026-11-15T12:00:00.000Z";
    assert.equal(isArchivedForGvraAllowance(archivedAt, grantTime), true);
    assert.equal(
      clientQualifiesForGvraMonthlyAllowance({
        archivedAt,
        hasNonAllowanceBillableServiceInMonth: true,
        grantTime,
      }),
      true
    );
    assert.equal(
      clientQualifiesForGvraMonthlyAllowance({
        archivedAt,
        hasNonAllowanceBillableServiceInMonth: false,
        grantTime,
      }),
      false
    );
  });

  it("excludes demo clients and discarded intake", () => {
    assert.equal(
      clientQualifiesForGvraMonthlyAllowance({
        archivedAt: null,
        isDemo: true,
        hasNonAllowanceBillableServiceInMonth: true,
        grantTime,
      }),
      false
    );
    assert.equal(
      clientQualifiesForGvraMonthlyAllowance({
        archivedAt: null,
        intakeStatus: "discarded",
        hasNonAllowanceBillableServiceInMonth: true,
        grantTime,
      }),
      false
    );
  });

  it("treats pending-archive (future archived_at) as neither active nor archived path", () => {
    const pending = "2026-12-02T00:00:00.000Z";
    assert.equal(isActiveForGvraAllowance(pending), false);
    assert.equal(isArchivedForGvraAllowance(pending, grantTime), false);
    assert.equal(
      clientQualifiesForGvraMonthlyAllowance({
        archivedAt: pending,
        hasNonAllowanceBillableServiceInMonth: true,
        grantTime,
      }),
      false
    );
  });
});

describe("entryIsNonAllowanceBillableService", () => {
  it("accepts ordinary billable non-rejected entries", () => {
    assert.equal(
      entryIsNonAllowanceBillableService(
        { duration_minutes: 60, status: "approved", flags: null },
        { code: "JT-CSE-001", counts_toward_client_billable: true }
      ),
      true
    );
  });

  it("rejects allowance rows, rejected rows, and non-billable activities", () => {
    assert.equal(
      entryIsNonAllowanceBillableService(
        {
          duration_minutes: 120,
          status: "approved",
          flags: { gvra_monthly_admin_allowance: true },
        },
        { code: "JT-CSE-051", counts_toward_client_billable: true }
      ),
      false
    );
    assert.equal(
      entryIsNonAllowanceBillableService(
        { duration_minutes: 60, status: "rejected", flags: null },
        { code: "JT-CSE-001", counts_toward_client_billable: true }
      ),
      false
    );
    assert.equal(
      entryIsNonAllowanceBillableService(
        { duration_minutes: 60, status: "approved", flags: null },
        { code: "JT-ACT-099", counts_toward_client_billable: false }
      ),
      false
    );
  });
});

describe("pickGvraAllowanceAssigneeUserId", () => {
  const events: AssignmentEventRow[] = [
    {
      client_id: "c1",
      es_user_id: "es-old",
      effective_at: "2026-10-01T00:00:00.000Z",
    },
    {
      client_id: "c1",
      es_user_id: "es-nov",
      effective_at: "2026-11-10T00:00:00.000Z",
    },
    {
      client_id: "c1",
      es_user_id: "es-dec",
      effective_at: "2026-12-05T00:00:00.000Z",
    },
  ];

  it("prefers the current assignee when present", () => {
    assert.equal(
      pickGvraAllowanceAssigneeUserId({
        currentAssigneeUserId: "es-current",
        assignmentEvents: events,
        monthKey: "2026-11",
      }),
      "es-current"
    );
  });

  it("falls back to the last assignment overlapping the month when current is gone", () => {
    assert.equal(
      pickGvraAllowanceAssigneeUserId({
        currentAssigneeUserId: null,
        assignmentEvents: events,
        monthKey: "2026-11",
      }),
      "es-nov"
    );
  });

  it("returns null when neither current nor month-overlapping assignee exists", () => {
    assert.equal(
      pickGvraAllowanceAssigneeUserId({
        currentAssigneeUserId: null,
        assignmentEvents: [],
        monthKey: "2026-11",
      }),
      null
    );
  });
});
