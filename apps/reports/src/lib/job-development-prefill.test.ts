import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assembleContactLogMonthNarrative,
  billedHoursForContactLogTimeEntry,
  effectiveContactLogServiceDateYmd,
  formatContactLogNarrativeLine,
  formatMonthlyBilledHoursTotalLine,
  isYmdInInclusiveRange,
  reportMonthBounds,
  sumContactLogLineBilledHours,
} from "./job-development-prefill";

describe("reportMonthBounds", () => {
  it("returns inclusive YMD bounds for a valid month", () => {
    assert.deepEqual(reportMonthBounds("2026-02"), { start: "2026-02-01", end: "2026-02-28" });
    assert.deepEqual(reportMonthBounds("2024-02"), { start: "2024-02-01", end: "2024-02-29" });
  });

  it("rejects invalid month keys", () => {
    assert.equal(reportMonthBounds("2026-13"), null);
    assert.equal(reportMonthBounds("bad"), null);
  });
});

describe("effectiveContactLogServiceDateYmd", () => {
  it("prefers linked time entry service_date", () => {
    assert.equal(
      effectiveContactLogServiceDateYmd("2026-11-01T04:00:00.000Z", {
        service_date: "2026-10-31",
      }),
      "2026-10-31"
    );
  });

  it("falls back to America/New_York date from created_at", () => {
    // 2026-11-01 03:30 UTC is still Oct 31 evening in New York (EDT).
    assert.equal(
      effectiveContactLogServiceDateYmd("2026-11-01T03:30:00.000Z", null),
      "2026-10-31"
    );
    assert.equal(
      effectiveContactLogServiceDateYmd("2026-11-01T12:00:00.000Z", null),
      "2026-11-01"
    );
  });
});

describe("isYmdInInclusiveRange", () => {
  it("selects rows inside the service-date month window", () => {
    const bounds = reportMonthBounds("2026-11");
    assert.ok(bounds);
    assert.equal(isYmdInInclusiveRange("2026-10-31", bounds.start, bounds.end), false);
    assert.equal(isYmdInInclusiveRange("2026-11-01", bounds.start, bounds.end), true);
    assert.equal(isYmdInInclusiveRange("2026-11-30", bounds.start, bounds.end), true);
    assert.equal(isYmdInInclusiveRange("2026-12-01", bounds.start, bounds.end), false);
  });
});

describe("billedHoursForContactLogTimeEntry", () => {
  it("rounds minutes to billed line hours", () => {
    assert.equal(
      billedHoursForContactLogTimeEntry({
        duration_minutes: 75,
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      }),
      1.5
    );
  });

  it("returns null for note-only JT-ACT-099", () => {
    assert.equal(
      billedHoursForContactLogTimeEntry({
        duration_minutes: 30,
        service_activity_types: { code: "JT-ACT-099", counts_toward_client_billable: false },
      }),
      null
    );
  });
});

describe("formatContactLogNarrativeLine", () => {
  it("adds billed hours on the line when present", () => {
    assert.equal(
      formatContactLogNarrativeLine("Nov 3, 2026", "Employer outreach", 1.5),
      "Nov 3, 2026 — Employer outreach (1.5 billed hrs)"
    );
    assert.equal(
      formatContactLogNarrativeLine("Nov 3, 2026", "Note only", null),
      "Nov 3, 2026 — Note only"
    );
  });
});

describe("monthly billed hours total", () => {
  it("sums line hours at half-hour precision", () => {
    assert.equal(sumContactLogLineBilledHours([1.5, 1, null, 0.5]), 3);
  });

  it("includes GVRA reporting hours in the footer when granted", () => {
    assert.equal(
      formatMonthlyBilledHoursTotalLine("2026-11", 1.5, false),
      "Total billed hours for November 2026: 1.5"
    );
    assert.equal(
      formatMonthlyBilledHoursTotalLine("2026-11", 1.5, true),
      "Total billed hours for November 2026: 3.5 (includes 2 GVRA monthly reporting hours)"
    );
  });

  it("assembles body and footer for month narrative", () => {
    const text = assembleContactLogMonthNarrative({
      monthKey: "2026-11",
      bodyLines: ["Nov 1, 2026 — Coaching (1 billed hrs)"],
      contactLogHoursSum: 1,
      gvraReportingIncluded: true,
    });
    assert.match(text, /Nov 1, 2026 — Coaching/);
    assert.match(text, /Total billed hours for November 2026: 3/);
    assert.match(text, /GVRA monthly reporting hours/);
  });
});