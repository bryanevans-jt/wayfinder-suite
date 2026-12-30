import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assembleContactLogMonthNarrative,
  billedHoursForContactLogTimeEntry,
  contactLogNarrativeBodyLinesForReport,
  contactLogPublicTextForReport,
  effectiveContactLogServiceDateYmd,
  formatContactLogNarrativeLine,
  formatMonthlyBilledHoursTotalLine,
  isYmdInInclusiveRange,
  reportMonthBounds,
  sumContactLogLineBilledHours,
  sumIjpBilledHoursBreakdown,
} from "./job-development-prefill";
import { inferDirectFromPresenceAndDelivery } from "./gvra-se-timesheet-autofill";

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

describe("GVRA report contact log text excludes internal notes", () => {
  it("uses public progress notes and ignores contact_logs.notes", () => {
    assert.equal(
      contactLogPublicTextForReport({
        public_outcome: "Met with employer about openings",
        notes: "INTERNAL: salary discussion — do not share",
        outcome: null,
      }),
      "Met with employer about openings"
    );
  });

  it("falls back to legacy outcome but never to internal notes", () => {
    assert.equal(
      contactLogPublicTextForReport({
        public_outcome: null,
        outcome: "Legacy public outcome",
        notes: "staff-only detail",
      }),
      "Legacy public outcome"
    );
    assert.equal(
      contactLogPublicTextForReport({
        public_outcome: null,
        outcome: null,
        notes: "staff-only detail",
      }),
      ""
    );
  });

  it("builds monthly narrative body lines without internal notes", () => {
    const lines = contactLogNarrativeBodyLinesForReport({
      whenLabel: "Nov 3, 2026",
      public_outcome: "Job development outreach",
      notes: "INTERNAL: client preference about night shift",
      billedHours: 1.5,
    });
    assert.deepEqual(lines, [
      "Nov 3, 2026 — Job development outreach (1.5 billed hrs)",
    ]);
    assert.equal(
      lines.some((line) => /INTERNAL|night shift/i.test(line)),
      false
    );
  });

  it("still includes regular progress notes in the assembled month narrative", () => {
    const bodyLines = contactLogNarrativeBodyLinesForReport({
      whenLabel: "Nov 1, 2026",
      public_outcome: "Coaching on interview prep",
      notes: "do not export this",
      billedHours: 1,
    });
    const text = assembleContactLogMonthNarrative({
      monthKey: "2026-11",
      bodyLines,
      contactLogHoursSum: 1,
      gvraReportingIncluded: false,
    });
    assert.match(text, /Coaching on interview prep/);
    assert.doesNotMatch(text, /do not export this/);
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

  it("breaks down Individual Job Placement direct and indirect hours under the total", () => {
    assert.equal(inferDirectFromPresenceAndDelivery({ client_present: true }), true);
    assert.equal(inferDirectFromPresenceAndDelivery({ client_present: false }), false);
    assert.equal(
      inferDirectFromPresenceAndDelivery({
        client_present: null,
        delivery_mode: "in_person",
      }),
      true
    );
    assert.equal(
      inferDirectFromPresenceAndDelivery({
        client_present: null,
        delivery_mode: "virtual",
      }),
      false
    );
    assert.equal(
      inferDirectFromPresenceAndDelivery({
        client_present: null,
        delivery_mode: null,
      }),
      null
    );

    const breakdown = sumIjpBilledHoursBreakdown([
      { hours: 1.5, isDirect: true },
      { hours: 1, isDirect: false },
      { hours: 0.5, isDirect: null },
    ]);
    assert.deepEqual(breakdown, { direct: 1.5, indirect: 1, unclassified: 0.5 });
    assert.equal(
      breakdown.direct + breakdown.indirect + breakdown.unclassified,
      3
    );

    const text = formatMonthlyBilledHoursTotalLine("2026-11", 3, false, breakdown);
    assert.match(text, /Direct billed hours for November 2026: 1\.5/);
    assert.match(text, /Indirect billed hours for November 2026: 1/);
    assert.match(text, /Unclassified billed hours for November 2026: 0\.5/);
    assert.match(text, /Total billed hours for November 2026: 3/);
  });

  it("omits unclassified line when every Individual Job Placement hour is classified", () => {
    const breakdown = sumIjpBilledHoursBreakdown([
      { hours: 2, isDirect: true },
      { hours: 1, isDirect: false },
    ]);
    const text = formatMonthlyBilledHoursTotalLine("2026-11", 3, true, breakdown);
    assert.match(text, /Direct billed hours for November 2026: 2/);
    assert.match(text, /Indirect billed hours for November 2026: 1/);
    assert.doesNotMatch(text, /Unclassified/);
    assert.match(
      text,
      /Total billed hours for November 2026: 5 \(includes 2 GVRA monthly reporting hours\)/
    );
  });
});