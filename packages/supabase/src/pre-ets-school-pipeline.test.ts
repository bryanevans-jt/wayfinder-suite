import assert from "node:assert/strict";
import test from "node:test";
import { authorizationMatchesProgramGroupHeader } from "./pre-ets-program-group-roster";
import {
  PRE_ETS_PAGED_AUTH_ORDER,
  PRE_ETS_PAGED_ORDER_BY_ID,
  pickRepresentativePreEtsAuthorization,
  sortPreEtsAuthorizationsForPipeline,
} from "./pre-ets-school-pipeline";
import { normalizePreEtsServiceMonth } from "./pre-ets-service-month";
import { fetchAllPostgrestRows } from "./postgrest-fetch-all";

test("pickRepresentativePreEtsAuthorization prefers group then pending", () => {
  const auths = [
    { id: "a", auth_type: "individual" },
    { id: "b", auth_type: "pending" },
    { id: "c", auth_type: "group" },
  ];
  assert.equal(pickRepresentativePreEtsAuthorization(auths)?.id, "c");

  const pendingFirst = [
    { id: "p", auth_type: "pending" },
    { id: "i", auth_type: "individual" },
  ];
  assert.equal(pickRepresentativePreEtsAuthorization(pendingFirst)?.id, "p");

  const individuals = [
    { id: "i1", auth_type: "individual" },
    { id: "i2", auth_type: "individual" },
  ];
  assert.equal(pickRepresentativePreEtsAuthorization(individuals)?.id, "i1");
});

test("pipeline auth pick ignores authorizations from another group header line", () => {
  const programGroup = {
    worksheet_header_key: "dougherty county high school - group 2",
    header_raw: "DOUGHERTY COUNTY HIGH SCHOOL - GROUP 2 -",
  };
  const auths = [
    {
      id: "g1",
      auth_type: "group",
      auth_number: "12345",
      worksheet_header_key: "dougherty county high school - group 1",
    },
    {
      id: "g2",
      auth_type: "group",
      auth_number: "67890",
      worksheet_header_key: "dougherty county high school - group 2",
    },
  ];
  const scoped = auths.filter((a) =>
    authorizationMatchesProgramGroupHeader(programGroup, a.worksheet_header_key)
  );
  assert.equal(pickRepresentativePreEtsAuthorization(scoped)?.id, "g2");
});

test("sortPreEtsAuthorizationsForPipeline keeps multi-auth Peach-style groups distinct and ordered", () => {
  const peach = sortPreEtsAuthorizationsForPipeline([
    { id: "b", auth_type: "group", auth_number: "25732" },
    { id: "a", auth_type: "group", auth_number: "25720" },
  ]);
  assert.deepEqual(
    peach.map((a) => a.auth_number),
    ["25720", "25732"]
  );

  const mixed = sortPreEtsAuthorizationsForPipeline([
    { id: "i1", auth_type: "individual", auth_number: "999" },
    { id: "p1", auth_type: "pending", auth_number: null },
    { id: "g2", auth_type: "group", auth_number: "25732" },
    { id: "g1", auth_type: "group", auth_number: "25720" },
  ]);
  assert.deepEqual(
    mixed.map((a) => a.id),
    ["g1", "g2", "p1", "i1"]
  );
});

test("normalizePreEtsServiceMonth rejects invalid months before date filters", () => {
  assert.equal(normalizePreEtsServiceMonth("2026-10"), "2026-10-01");
  assert.equal(normalizePreEtsServiceMonth("2026-10-01"), "2026-10-01");
  for (const bad of ["d", "doollxx", "2026-13", "2026-02-30"]) {
    assert.throws(() => normalizePreEtsServiceMonth(bad), /YYYY-MM/, bad);
  }
});

test("pipeline paged reads use deterministic id ordering", () => {
  assert.deepEqual(PRE_ETS_PAGED_ORDER_BY_ID, {
    column: "id",
    ascending: true,
  });
  assert.ok(
    PRE_ETS_PAGED_AUTH_ORDER.some((spec) => spec.column === "id"),
    "auth pages must tie-break on id"
  );
});

test("paged roster-entries and program-groups reads pass id order to PostgREST", async () => {
  const orderByTable = new Map<string, string[]>();

  function makeBuilder(table: string) {
    const orders: string[] = [];
    const builder: {
      in: () => typeof builder;
      eq: () => typeof builder;
      is: () => typeof builder;
      order: (column: string) => typeof builder;
      range: () => Promise<{ data: { id: string }[]; error: null }>;
    } = {
      in() {
        return builder;
      },
      eq() {
        return builder;
      },
      is() {
        return builder;
      },
      order(column: string) {
        orders.push(column);
        orderByTable.set(table, [...orders]);
        return builder;
      },
      async range() {
        return { data: [{ id: "row-1" }], error: null };
      },
    };
    return builder;
  }

  const admin = {
    from(table: string) {
      return {
        select(_cols: string) {
          return makeBuilder(table);
        },
      };
    },
  };

  await fetchAllPostgrestRows<{ id: string }>(
    admin as never,
    "pre_ets_program_groups",
    "id",
    { order: PRE_ETS_PAGED_ORDER_BY_ID }
  );
  await fetchAllPostgrestRows<{ id: string }>(
    admin as never,
    "pre_ets_roster_entries",
    "authorization_id",
    { order: PRE_ETS_PAGED_ORDER_BY_ID }
  );

  assert.deepEqual(orderByTable.get("pre_ets_program_groups"), ["id"]);
  assert.deepEqual(orderByTable.get("pre_ets_roster_entries"), ["id"]);
});
