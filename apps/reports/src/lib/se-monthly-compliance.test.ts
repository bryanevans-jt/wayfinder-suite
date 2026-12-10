import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isMonthlyReportOnTimeForKpi,
  isMonthlyReportSubmissionOpen,
  monthlyReportKpiOnTimeDueAt,
  monthlyReportSubmissionClosesAt,
} from "./se-monthly-compliance";

describe("monthly report KPI on-time (end of 5th ET)", () => {
  it("treats submission at end of the 5th as on time and the 6th as late", () => {
    const reportingMonth = "2026-11";
    const onTimeDue = monthlyReportKpiOnTimeDueAt(reportingMonth);

    // Just before KPI cutoff → on time
    assert.equal(
      isMonthlyReportOnTimeForKpi({
        submittedAt: new Date(onTimeDue.getTime() - 1000),
        reportingMonth,
      }),
      true
    );
    // Exactly at inclusive end → on time
    assert.equal(
      isMonthlyReportOnTimeForKpi({
        submittedAt: onTimeDue,
        reportingMonth,
      }),
      true
    );
    // One ms after KPI cutoff → late for KPI
    assert.equal(
      isMonthlyReportOnTimeForKpi({
        submittedAt: new Date(onTimeDue.getTime() + 1),
        reportingMonth,
      }),
      false
    );
  });
});

describe("monthly report submission window (through 10th ET)", () => {
  it("allows submission through the end of the 10th and closes afterward", () => {
    const reportingMonth = "2026-11";
    const closesAt = monthlyReportSubmissionClosesAt(reportingMonth);

    // During November (reporting month) → open
    assert.equal(
      isMonthlyReportSubmissionOpen({
        now: new Date("2026-11-15T17:00:00.000Z"),
        reportingMonth,
      }),
      true
    );
    // On the 5th of December → still open (past KPI but within window)
    assert.equal(
      isMonthlyReportSubmissionOpen({
        now: new Date("2026-12-05T20:00:00.000Z"),
        reportingMonth,
      }),
      true
    );
    // At inclusive close → still open
    assert.equal(
      isMonthlyReportSubmissionOpen({
        now: closesAt,
        reportingMonth,
      }),
      true
    );
    // After the 10th → closed (do not treat as in-window)
    assert.equal(
      isMonthlyReportSubmissionOpen({
        now: new Date(closesAt.getTime() + 1),
        reportingMonth,
      }),
      false
    );
  });

  it("keeps submission open after the KPI 5th boundary through the 10th", () => {
    const reportingMonth = "2026-10";
    const kpiDue = monthlyReportKpiOnTimeDueAt(reportingMonth);
    const afterKpi = new Date(kpiDue.getTime() + 60_000);
    assert.equal(isMonthlyReportOnTimeForKpi({ submittedAt: afterKpi, reportingMonth }), false);
    assert.equal(
      isMonthlyReportSubmissionOpen({ now: afterKpi, reportingMonth }),
      true
    );
  });
});
