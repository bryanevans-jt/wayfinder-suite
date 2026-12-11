import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAccessAccountsClientsList,
  collectAccountsClientFilterOptions,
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
    contactEmail: null,
    sortLastName: "Z",
    sortFirstName: "A",
    serviceName: null,
    stageTitle: null,
    assignedEsName: null,
    counselorName: null,
    officeName: null,
    supervisorName: null,
    archivedAt: null,
    whereKey: "in_service",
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

describe("collectAccountsClientFilterOptions", () => {
  const rows = [
    row({
      clientId: "c1",
      clientName: "Ada",
      assignedEsName: "  Pat Specialist ",
      counselorName: "Casey Counselor",
      officeName: "Valdosta - District 2",
      serviceName: "Individual Job Placement",
      stageTitle: "  Job Development ",
    }),
    row({
      clientId: "c2",
      clientName: "Grace",
      assignedEsName: "Morgan Specialist",
      counselorName: "Casey Counselor",
      officeName: "Macon - District 1",
      serviceName: "Supported Employment",
      stageTitle: "Intake Call",
    }),
    row({
      clientId: "c3",
      clientName: "Zoe",
      assignedEsName: null,
      counselorName: "   ",
      officeName: null,
      serviceName: "  ",
      stageTitle: "   ",
    }),
    row({
      clientId: "c4",
      clientName: "Alan",
      assignedEsName: "Pat Specialist",
      counselorName: "Yara Counselor",
      officeName: "Valdosta - District 2",
      serviceName: "Individual Job Placement",
      stageTitle: "Job Development",
    }),
  ];

  it("dedupes, trims, drops blanks, and sorts alphabetically", () => {
    assert.deepEqual(collectAccountsClientFilterOptions(rows, "assignedEsName"), [
      "Morgan Specialist",
      "Pat Specialist",
    ]);
    assert.deepEqual(collectAccountsClientFilterOptions(rows, "counselorName"), [
      "Casey Counselor",
      "Yara Counselor",
    ]);
    assert.deepEqual(collectAccountsClientFilterOptions(rows, "officeName"), [
      "Macon - District 1",
      "Valdosta - District 2",
    ]);
    assert.deepEqual(collectAccountsClientFilterOptions(rows, "serviceName"), [
      "Individual Job Placement",
      "Supported Employment",
    ]);
    assert.deepEqual(collectAccountsClientFilterOptions(rows, "stageTitle"), [
      "Intake Call",
      "Job Development",
    ]);
  });
});

describe("filterAccountsClientListRows", () => {
  const rows = [
    row({
      clientId: "c1",
      clientName: "Ada Lovelace",
      contactEmail: "ada@example.com",
      sortLastName: "Lovelace",
      sortFirstName: "Ada",
      serviceName: "Individual Job Placement",
      assignedEsName: "Pat Specialist",
      counselorName: "Casey Counselor",
      officeName: "Valdosta - District 2",
      whereKey: "in_service",
      stageTitle: "Job Development",
    }),
    row({
      clientId: "c2",
      clientName: "Grace Hopper",
      contactEmail: "grace@example.com",
      sortLastName: "Hopper",
      sortFirstName: "Grace",
      stageTitle: "Job Development",
      serviceName: "Supported Employment",
      assignedEsName: "Morgan Specialist",
      counselorName: "Yara Counselor",
      officeName: "Macon - District 1",
      whereKey: "intake",
      supervisorName: "Sam Supervisor",
    }),
    row({
      clientId: "c3",
      clientName: "Zoe Unassigned",
      contactEmail: null,
      sortLastName: "Unassigned",
      sortFirstName: "Zoe",
      assignedEsName: null,
      counselorName: null,
      officeName: null,
      whereKey: "closed",
      archivedAt: "2026-01-01T00:00:00Z",
    }),
  ];

  it("searches by client name case-insensitively", () => {
    const hit = filterAccountsClientListRows(rows, "lovelace");
    assert.equal(hit.length, 1);
    assert.equal(hit[0]?.clientId, "c1");
  });

  it("searches by client email", () => {
    const hit = filterAccountsClientListRows(rows, "grace@example");
    assert.equal(hit.length, 1);
    assert.equal(hit[0]?.clientId, "c2");
  });

  it("does not match specialist/office text in the name/email search box", () => {
    assert.equal(filterAccountsClientListRows(rows, "casey").length, 0);
    assert.equal(filterAccountsClientListRows(rows, "valdosta").length, 0);
  });

  it("returns all rows for empty query", () => {
    assert.equal(filterAccountsClientListRows(rows, "  ").length, 3);
  });

  it("filters by specialist dropdown alone", () => {
    const hit = filterAccountsClientListRows(rows, "", { specialist: "Pat Specialist" });
    assert.deepEqual(
      hit.map((r) => r.clientId),
      ["c1"]
    );
  });

  it("filters by counselor dropdown alone", () => {
    const hit = filterAccountsClientListRows(rows, "", { counselor: "Yara Counselor" });
    assert.deepEqual(
      hit.map((r) => r.clientId),
      ["c2"]
    );
  });

  it("filters by office dropdown alone", () => {
    const hit = filterAccountsClientListRows(rows, "", {
      office: "Macon - District 1",
    });
    assert.deepEqual(
      hit.map((r) => r.clientId),
      ["c2"]
    );
  });

  it("filters by where-they-are / stage pipeline alone", () => {
    assert.deepEqual(
      filterAccountsClientListRows(rows, "", { where: "intake" }).map((r) => r.clientId),
      ["c2"]
    );
    assert.deepEqual(
      filterAccountsClientListRows(rows, "", { where: "closed" }).map((r) => r.clientId),
      ["c3"]
    );
    assert.deepEqual(
      filterAccountsClientListRows(rows, "", { where: "in_service" }).map((r) => r.clientId),
      ["c1"]
    );
  });

  it("filters by service dropdown alone", () => {
    const hit = filterAccountsClientListRows(rows, "", {
      service: "Supported Employment",
    });
    assert.deepEqual(
      hit.map((r) => r.clientId),
      ["c2"]
    );
  });

  it("filters by stage dropdown alone", () => {
    const hit = filterAccountsClientListRows(rows, "", {
      stage: "Job Development",
    });
    assert.deepEqual(
      hit.map((r) => r.clientId).sort(),
      ["c1", "c2"]
    );
    assert.equal(
      filterAccountsClientListRows(rows, "", { stage: "Missing Stage" }).length,
      0
    );
  });

  it("combines dropdowns with each other and with name/email search", () => {
    const combined = filterAccountsClientListRows(rows, "ada", {
      specialist: "Pat Specialist",
      counselor: "Casey Counselor",
      office: "Valdosta - District 2",
      where: "in_service",
      service: "Individual Job Placement",
      stage: "Job Development",
    });
    assert.deepEqual(
      combined.map((r) => r.clientId),
      ["c1"]
    );

    const none = filterAccountsClientListRows(rows, "ada", {
      specialist: "Morgan Specialist",
    });
    assert.equal(none.length, 0);

    const stageMiss = filterAccountsClientListRows(rows, "ada", {
      stage: "Intake Call",
    });
    assert.equal(stageMiss.length, 0);
  });

  it("blank dropdown values do not exclude unassigned rows", () => {
    const hit = filterAccountsClientListRows(rows, "", {
      specialist: "  ",
      counselor: "",
      office: undefined,
      where: "",
      service: undefined,
      stage: "",
    });
    assert.equal(hit.length, 3);
    assert.ok(hit.some((r) => r.clientId === "c3"));
  });

  it("works with sorting after dropdown filters", () => {
    const multi = filterAccountsClientListRows(
      [
        ...rows,
        row({
          clientId: "c4",
          clientName: "Alan Turing",
          sortLastName: "Turing",
          sortFirstName: "Alan",
          assignedEsName: "Morgan Specialist",
          counselorName: "Casey Counselor",
          officeName: "Valdosta - District 2",
          serviceName: "Individual Job Placement",
          whereKey: "in_service",
        }),
      ],
      "",
      { office: "Valdosta - District 2" }
    );
    assert.deepEqual(
      sortAccountsClientListRows(multi, "specialist", "asc").map((r) => r.clientId),
      ["c4", "c1"]
    );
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
      officeName: null,
    }),
    row({
      clientId: "c-pat",
      clientName: "Ada Lovelace",
      sortLastName: "Lovelace",
      sortFirstName: "Ada",
      assignedEsName: "Pat Specialist",
      counselorName: "Casey Counselor",
      officeName: "Valdosta - District 3",
    }),
    row({
      clientId: "c-morgan",
      clientName: "Grace Hopper",
      sortLastName: "Hopper",
      sortFirstName: "Grace",
      assignedEsName: "Morgan Specialist",
      counselorName: null,
      officeName: "Macon - District 1",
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

  it("sorts by office ascending and descending with nulls last", () => {
    const asc = sortAccountsClientListRows(rows, "office", "asc").map((r) => r.clientId);
    assert.deepEqual(asc, ["c-morgan", "c-pat", "c-null-es"]);

    const desc = sortAccountsClientListRows(rows, "office", "desc").map((r) => r.clientId);
    assert.deepEqual(desc, ["c-pat", "c-morgan", "c-null-es"]);
  });

  it("keeps client-name order as the default sort", () => {
    const byClient = sortAccountsClientListRows(rows, "client", "asc").map((r) => r.clientId);
    assert.deepEqual(byClient, ["c-morgan", "c-pat", "c-null-es"]);
  });
});
