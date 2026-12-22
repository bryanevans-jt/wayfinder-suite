import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAllowSeTimesheetEmailSigning,
  formatSeTimesheetSignatureDate,
  normalizeSeTimesheetServiceMonth,
  seTimesheetNeedsDriveRegenerate,
  shouldUseGvraSeTimesheetPdfLayout,
} from "./gvra-se-timesheet-signatures";

describe("gvra-se-timesheet-signatures", () => {
  it("normalizes service months to first-of-month", () => {
    assert.equal(normalizeSeTimesheetServiceMonth("2027-01"), "2027-01-01");
    assert.equal(normalizeSeTimesheetServiceMonth("2027-03-15"), "2027-03-01");
    assert.equal(normalizeSeTimesheetServiceMonth("2027-13"), null);
    assert.equal(normalizeSeTimesheetServiceMonth(""), null);
    assert.equal(normalizeSeTimesheetServiceMonth(null), null);
  });

  it("formats signature dates without time", () => {
    assert.equal(formatSeTimesheetSignatureDate("2027-01-15T22:41:00.000Z"), "Jan 15, 2027");
    assert.equal(formatSeTimesheetSignatureDate("2027-02-01"), "Feb 1, 2027");
    assert.equal(formatSeTimesheetSignatureDate(null), "");
  });

  it("gates email signing allow to super_admin only", () => {
    assert.equal(canAllowSeTimesheetEmailSigning("super_admin"), true);
    assert.equal(canAllowSeTimesheetEmailSigning("admin"), false);
    assert.equal(canAllowSeTimesheetEmailSigning("operations_specialist"), false);
    assert.equal(canAllowSeTimesheetEmailSigning("es"), false);
    assert.equal(canAllowSeTimesheetEmailSigning("accountant"), false);
    assert.equal(canAllowSeTimesheetEmailSigning("vocational_director"), false);
    assert.equal(canAllowSeTimesheetEmailSigning(null), false);
  });

  it("needs Drive regenerate only when a timesheet Drive file already exists", () => {
    assert.equal(
      seTimesheetNeedsDriveRegenerate({ timesheet_drive_file_id: "drive-file-1" }),
      true
    );
    assert.equal(seTimesheetNeedsDriveRegenerate({ timesheet_drive_file_id: "  " }), false);
    assert.equal(seTimesheetNeedsDriveRegenerate({ timesheet_drive_file_id: null }), false);
    assert.equal(seTimesheetNeedsDriveRegenerate(null), false);
    assert.equal(seTimesheetNeedsDriveRegenerate(undefined), false);
  });

  it("selects GVRA SE timesheet layout for Traditional SE months from 2027-01", () => {
    assert.equal(
      shouldUseGvraSeTimesheetPdfLayout({
        serviceName: "Traditional Supported Employment",
        monthKey: "2027-01",
      }),
      true
    );
    assert.equal(
      shouldUseGvraSeTimesheetPdfLayout({
        serviceName: "Traditional Supported Employment (GA)",
        monthKey: "2027-06-01",
      }),
      true
    );
    assert.equal(
      shouldUseGvraSeTimesheetPdfLayout({
        serviceName: "Traditional Supported Employment",
        monthKey: "2026-12",
      }),
      false
    );
    assert.equal(
      shouldUseGvraSeTimesheetPdfLayout({
        serviceName: "Individual Job Placement",
        monthKey: "2027-01",
      }),
      false
    );
    assert.equal(
      shouldUseGvraSeTimesheetPdfLayout({
        serviceName: "Job Coaching (GA)",
        monthKey: "2027-03",
      }),
      false
    );
    assert.equal(
      shouldUseGvraSeTimesheetPdfLayout({
        serviceName: null,
        monthKey: "2027-01",
      }),
      false
    );
  });
});
