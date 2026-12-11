import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAccessAccountsClientsList,
  compareAccountsClientOptionalLabel,
  filterAccountsClientListRows,
  resolveAccountsClientSupervisorUserId,
  sortAccountsClientListRows,
  type AccountsClientListRow,
} from "./accounts-client-list";

function row(
  partial: Partial<AccountsClientListRow> & { clientId: string; clientName: string }
): AccountsClientListRow {
  return {
    sortLastName: "Z",
    sortFirstName: "A",
    serviceName: null,
    stageTitle: null,
    assignedEsName: null,
    counselorName: null,
    districtLabel: null,
    supervisorName: null,
    archivedAt: null,
    ...partial,
  };
}

describe("canAccessAccountsClientsList", () => {
  it("allows accountant and other view-profile roles that are not field specialists", () => {
    assert.equal(canAccessAccountsClientsList("accountant"), true);
    assert.equal(canAccessAccountsClientsList("admin"), true);
    assert.equal(canAccessAccountsClientsList("super_admin"), true);
    assert.equal(canAccessAccountsClientsList("operations_specialist"), true);
    assert.equal(canAccessAccountsClientsList("hospitality_specialist"), true);
    assert.equal(canAccessAccountsClientsList("vocational_director"), true);
    assert.equal(canAccessAccountsClientsList("transition_director"), true);
  });

  it("denies field specialists, retired hr, and unrelated roles", () => {
    assert.equal(canAccessAccountsClientsList("es"), false);
    assert.equal(canAccessAccountsClientsList("transition_specialist"), false);
    assert.equal(canAccessAccountsClientsList("supervisor"), false);
    assert.equal(canAccessAccountsClientsList("hr"), false);
    assert.equal(canAccessAccountsClientsList("counselor"), false);
    assert.equal(canAccessAccountsClientsList(null), false);
  });
});

describe("resolveAccountsClientSupervisorUserId", () => {
  it("prefers clients.supervisor_user_id over ES supervisor link", () => {
    const id = resolveAccountsClientSupervisorUserId({
      clientSupervisorUserId: "sup-direct",
      assignedEsUserId: "es-1",
      supervisorByEsUserId: new Map([["es-1", "sup-from-es"]]),
    });
    assert.equal(id, "sup-direct");
  });

  it("falls back to supervisor_es_assignments via assigned ES", () => {
    const id = resolveAccountsClientSupervisorUserId({
      clientSupervisorUserId: null,
      assignedEsUserId: "es-1",
      supervisorByEsUserId: new Map([["es-1", "sup-from-es"]]),
    });
    assert.equal(id, "sup-from-es");
  });

  it("returns null when neither source has a supervisor", () => {
    const id = resolveAccountsClientSupervisorUserId({
      clientSupervisorUserId: "  ",
      assignedEsUserId: "es-1",
      supervisorByEsUserId: new Map(),
    });
    assert.equal(id, null);
  });
});

describe("filterAccountsClientListRows", () => {
  const rows = [
    row({
      clientId: "c1",
      clientName: "Ada Lovelace",
      sortLastName: "Lovelace",
      sortFirstName: "Ada",
      serviceName: "Individual Job Placement",
      assignedEsName: "Pat Specialist",
      counselorName: "Casey Counselor",
      districtLabel: "District 2",
    }),
    row({
      clientId: "c2",
      clientName: "Grace Hopper",
      sortLastName: "Hopper",
      sortFirstName: "Grace",
      stageTitle: "Job Development",
      supervisorName: "Sam Supervisor",
    }),
  ];

  it("filters by client name case-insensitively", () => {
    const hit = filterAccountsClientListRows(rows, "lovelace");
    assert.equal(hit.length, 1);
    assert.equal(hit[0]?.clientId, "c1");
  });

  it("filters by counselor and district", () => {
    assert.equal(filterAccountsClientListRows(rows, "casey").length, 1);
    assert.equal(filterAccountsClientListRows(rows, "district 2").length, 1);
  });

  it("returns all rows for empty query", () => {
    assert.equal(filterAccountsClientListRows(rows, "  ").length, 2);
  });
});

describe("compareAccountsClientOptionalLabel", () => {
  it("orders labels case-insensitively and keeps empties after named values", () => {
    assert.ok(compareAccountsClientOptionalLabel("Ann", "bob") < 0);
    assert.ok(compareAccountsClientOptionalLabel(null, "Ann") > 0);
    assert.ok(compareAccountsClientOptionalLabel("Ann", null) < 0);
    assert.equal(compareAccountsClientOptionalLabel(null, "  "), 0);
  });
});

describe("sortAccountsClientListRows", () => {
  const rows = [
    row({
      clientId: "c-null-es",
      clientName: "Zoe Unassigned",
      sortLastName: "Unassigned",
      sortFirstName: "Zoe",
      assignedEsName: null,
      counselorName: "Yara Counselor",
      districtLabel: null,
    }),
    row({
      clientId: "c-pat",
      clientName: "Ada Lovelace",
      sortLastName: "Lovelace",
      sortFirstName: "Ada",
      assignedEsName: "Pat Specialist",
      counselorName: "Casey Counselor",
      districtLabel: "District 3",
    }),
    row({
      clientId: "c-morgan",
      clientName: "Grace Hopper",
      sortLastName: "Hopper",
      sortFirstName: "Grace",
      assignedEsName: "Morgan Specialist",
      counselorName: null,
      districtLabel: "District 1",
    }),
  ];

  it("sorts by specialist ascending and descending with nulls last", () => {
    const asc = sortAccountsClientListRows(rows, "specialist", "asc").map((r) => r.clientId);
    assert.deepEqual(asc, ["c-morgan", "c-pat", "c-null-es"]);

    const desc = sortAccountsClientListRows(rows, "specialist", "desc").map((r) => r.clientId);
    assert.deepEqual(desc, ["c-pat", "c-morgan", "c-null-es"]);
  });

  it("sorts by counselor ascending and descending with nulls last", () => {
    const asc = sortAccountsClientListRows(rows, "counselor", "asc").map((r) => r.clientId);
    assert.deepEqual(asc, ["c-pat", "c-null-es", "c-morgan"]);

    const desc = sortAccountsClientListRows(rows, "counselor", "desc").map((r) => r.clientId);
    assert.deepEqual(desc, ["c-null-es", "c-pat", "c-morgan"]);
  });

  it("sorts by district ascending and descending with nulls last", () => {
    const asc = sortAccountsClientListRows(rows, "district", "asc").map((r) => r.clientId);
    assert.deepEqual(asc, ["c-morgan", "c-pat", "c-null-es"]);

    const desc = sortAccountsClientListRows(rows, "district", "desc").map((r) => r.clientId);
    assert.deepEqual(desc, ["c-pat", "c-morgan", "c-null-es"]);
  });

  it("keeps client-name order as the default sort", () => {
    const byClient = sortAccountsClientListRows(rows, "client", "asc").map((r) => r.clientId);
    assert.deepEqual(byClient, ["c-morgan", "c-pat", "c-null-es"]);
  });
});
