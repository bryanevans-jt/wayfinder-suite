import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lastDayOfMonthYmd } from "./client-authorizations";

describe("lastDayOfMonthYmd", () => {
  it("returns the real last day for 30-day months", () => {
    assert.equal(lastDayOfMonthYmd("2026-11"), "2026-11-30");
    assert.equal(lastDayOfMonthYmd("2026-11-15"), "2026-11-30");
    assert.equal(lastDayOfMonthYmd("2026-04-01"), "2026-04-30");
    assert.equal(lastDayOfMonthYmd("2026-06"), "2026-06-30");
    assert.equal(lastDayOfMonthYmd("2026-09-30"), "2026-09-30");
  });

  it("returns the real last day for February (non-leap and leap)", () => {
    assert.equal(lastDayOfMonthYmd("2025-02"), "2025-02-28");
    assert.equal(lastDayOfMonthYmd("2025-02-10"), "2025-02-28");
    assert.equal(lastDayOfMonthYmd("2024-02"), "2024-02-29");
    assert.equal(lastDayOfMonthYmd("2024-02-01"), "2024-02-29");
  });

  it("keeps 31-day months as day 31", () => {
    assert.equal(lastDayOfMonthYmd("2026-12"), "2026-12-31");
    assert.equal(lastDayOfMonthYmd("2026-01-05"), "2026-01-31");
    assert.equal(lastDayOfMonthYmd("2026-08"), "2026-08-31");
  });
});
