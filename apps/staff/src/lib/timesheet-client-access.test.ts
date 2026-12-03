import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTimesheetClientProfileHref,
  parseTimesheetMonthKey,
} from "./timesheet-client-access";

describe("parseTimesheetMonthKey", () => {
  it("accepts YYYY-MM keys", () => {
    assert.equal(parseTimesheetMonthKey("2026-11"), "2026-11");
    assert.equal(parseTimesheetMonthKey(" 2026-01 "), "2026-01");
  });

  it("rejects invalid values", () => {
    assert.equal(parseTimesheetMonthKey(null), null);
    assert.equal(parseTimesheetMonthKey("2026-13"), null);
    assert.equal(parseTimesheetMonthKey("11/2026"), null);
    assert.equal(parseTimesheetMonthKey("2026-11-01"), null);
  });
});

describe("buildTimesheetClientProfileHref", () => {
  it("includes month and es query params", () => {
    assert.equal(
      buildTimesheetClientProfileHref({
        clientId: "client-1",
        monthKey: "2026-11",
        esUserId: "es-1",
      }),
      "/dashboard/clients/client-1?month=2026-11&es=es-1"
    );
  });
});
