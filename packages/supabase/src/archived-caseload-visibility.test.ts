import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  archivedClientIncludedInMonthlyReportList,
  caseloadReportVisibilityMonthKeys,
  effectiveContactLogServiceDateYmd,
  entryCountsAsServiceOrReportingAllowance,
  monthHasReportableActivity,
  monthStillOwesMonthlyReport,
  monthlyFormalReportSlugForServiceName,
  reportingMonthFromJtsgVmrFields,
  reportingMonthFromJtsgVmrSnapshot,
  staysOnDefaultCaseloadDespiteArchive,
} from "./archived-caseload-visibility";

describe("monthlyFormalReportSlugForServiceName", () => {
  it("maps Traditional Supported Employment to seMonthly", () => {
    assert.equal(
      monthlyFormalReportSlugForServiceName("Traditional Supported Employment (GA)"),
      "seMonthly"
    );
    assert.equal(
      monthlyFormalReportSlugForServiceName("Traditional Supported Employment"),
      "seMonthly"
    );
  });

  it("maps IJP, WRT, and Job Coaching to jtsgvmr", () => {
    assert.equal(monthlyFormalReportSlugForServiceName("Individual Job Placement"), "jtsgvmr");
    assert.equal(monthlyFormalReportSlugForServiceName("IJP"), "jtsgvmr");
    assert.equal(
      monthlyFormalReportSlugForServiceName("Workplace Readiness Training (GA)"),
      "jtsgvmr"
    );
    assert.equal(monthlyFormalReportSlugForServiceName("Job Coaching"), "jtsgvmr");
  });

  it("does not assign a monthly slug for unrelated or customized SE programs", () => {
    assert.equal(monthlyFormalReportSlugForServiceName("Customized Supported Employment"), null);
    assert.equal(monthlyFormalReportSlugForServiceName("Pre-ETS"), null);
    assert.equal(monthlyFormalReportSlugForServiceName(null), null);
  });
});

describe("staysOnDefaultCaseloadDespiteArchive", () => {
  it("never hides active clients based on report status", () => {
    assert.equal(
      staysOnDefaultCaseloadDespiteArchive({
        archivedAt: null,
        owesMonthlyReportInVisibilityWindow: false,
      }),
      true
    );
    assert.equal(
      staysOnDefaultCaseloadDespiteArchive({
        archivedAt: null,
        owesMonthlyReportInVisibilityWindow: true,
      }),
      true
    );
    assert.equal(
      staysOnDefaultCaseloadDespiteArchive({
        archivedAt: "",
        owesMonthlyReportInVisibilityWindow: false,
      }),
      true
    );
  });

  it("keeps archived clients only while a monthly report is still owed", () => {
    assert.equal(
      staysOnDefaultCaseloadDespiteArchive({
        archivedAt: "2026-11-01T00:00:00.000Z",
        owesMonthlyReportInVisibilityWindow: true,
      }),
      true
    );
    assert.equal(
      staysOnDefaultCaseloadDespiteArchive({
        archivedAt: "2026-11-01T00:00:00.000Z",
        owesMonthlyReportInVisibilityWindow: false,
      }),
      false
    );
  });
});

describe("monthStillOwesMonthlyReport", () => {
  it("requires service/allowance or a contact log without a completed formal report", () => {
    assert.equal(
      monthStillOwesMonthlyReport({ hadServiceOrAllowance: true, reportCompleted: false }),
      true
    );
    assert.equal(
      monthStillOwesMonthlyReport({ hadServiceOrAllowance: true, reportCompleted: true }),
      false
    );
    assert.equal(
      monthStillOwesMonthlyReport({ hadServiceOrAllowance: false, reportCompleted: false }),
      false
    );
    assert.equal(
      monthStillOwesMonthlyReport({
        hadServiceOrAllowance: false,
        hadContactLog: true,
        reportCompleted: false,
      }),
      true
    );
    assert.equal(
      monthStillOwesMonthlyReport({
        hadServiceOrAllowance: false,
        hadContactLog: true,
        reportCompleted: true,
      }),
      false
    );
  });
});

describe("archivedClientIncludedInMonthlyReportList", () => {
  it("includes closed/archived clients with one contact log in the month", () => {
    assert.equal(
      archivedClientIncludedInMonthlyReportList({
        hadServiceOrAllowance: false,
        hadContactLog: true,
      }),
      true
    );
  });

  it("does not newly include clients with no logs and no service/allowance in the month", () => {
    assert.equal(
      archivedClientIncludedInMonthlyReportList({
        hadServiceOrAllowance: false,
        hadContactLog: false,
      }),
      false
    );
  });

  it("keeps existing service/allowance inclusion", () => {
    assert.equal(
      archivedClientIncludedInMonthlyReportList({
        hadServiceOrAllowance: true,
        hadContactLog: false,
      }),
      true
    );
  });
});

describe("monthHasReportableActivity", () => {
  it("is true when either contact log or service/allowance is present", () => {
    assert.equal(
      monthHasReportableActivity({ hadServiceOrAllowance: false, hadContactLog: false }),
      false
    );
    assert.equal(
      monthHasReportableActivity({ hadServiceOrAllowance: true, hadContactLog: false }),
      true
    );
    assert.equal(
      monthHasReportableActivity({ hadServiceOrAllowance: false, hadContactLog: true }),
      true
    );
  });
});

describe("effectiveContactLogServiceDateYmd", () => {
  it("prefers linked time-entry service_date over created_at", () => {
    assert.equal(
      effectiveContactLogServiceDateYmd("2026-11-01T04:00:00.000Z", "2026-10-15"),
      "2026-10-15"
    );
  });
});

describe("entryCountsAsServiceOrReportingAllowance", () => {
  it("counts GVRA allowance entries and ordinary billable service", () => {
    assert.equal(
      entryCountsAsServiceOrReportingAllowance(
        {
          duration_minutes: 120,
          flags: { gvra_monthly_admin_allowance: true },
          status: "approved",
        },
        { code: "JT-CSE-051", counts_toward_client_billable: true }
      ),
      true
    );
    assert.equal(
      entryCountsAsServiceOrReportingAllowance(
        {
          duration_minutes: 60,
          flags: null,
          status: "approved",
          counts_toward_client_billable: true,
        },
        { code: "JT-ACT-001", counts_toward_client_billable: true }
      ),
      true
    );
  });

  it("ignores rejected entries", () => {
    assert.equal(
      entryCountsAsServiceOrReportingAllowance(
        {
          duration_minutes: 60,
          flags: { gvra_monthly_admin_allowance: true },
          status: "rejected",
        },
        { code: "JT-CSE-051", counts_toward_client_billable: true }
      ),
      false
    );
  });
});

describe("caseloadReportVisibilityMonthKeys", () => {
  it("returns current and prior America/New_York calendar months", () => {
    // 2026-12-03 20:00 UTC is still Dec 3 in Eastern.
    const keys = caseloadReportVisibilityMonthKeys(new Date("2026-12-03T20:00:00.000Z"));
    assert.equal(keys.currentMonth, "2026-12");
    assert.equal(keys.priorMonth, "2026-11");
    assert.deepEqual(keys.months, ["2026-12", "2026-11"]);
  });

  it("rolls the prior month across year boundaries", () => {
    const keys = caseloadReportVisibilityMonthKeys(new Date("2026-01-15T17:00:00.000Z"));
    assert.equal(keys.currentMonth, "2026-01");
    assert.equal(keys.priorMonth, "2025-12");
  });
});

describe("reportingMonthFromJtsgVmrFields", () => {
  it("keeps YYYY-MM MonthofService values", () => {
    assert.equal(reportingMonthFromJtsgVmrFields("2026-11"), "2026-11");
    assert.equal(
      reportingMonthFromJtsgVmrSnapshot({ MonthofService: "2026-10" }),
      "2026-10"
    );
  });

  it("derives YYYY-MM from legacy month ranges using created_at year", () => {
    assert.equal(
      reportingMonthFromJtsgVmrFields("11/01-11/30", "2026-12-01T12:00:00.000Z"),
      "2026-11"
    );
  });

  it("returns null for empty or unparseable values", () => {
    assert.equal(reportingMonthFromJtsgVmrFields(""), null);
    assert.equal(reportingMonthFromJtsgVmrFields("November 2026"), null);
  });
});
