import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPage6RenameMap,
  dateFieldName,
  formatDisplayDate,
  formatHoursFromMinutes,
  formatSignatureDate,
  inCommunityFieldName,
  overflowAbsoluteRow,
  overflowPageCountForEntries,
  totalHoursFieldName,
} from "./timesheet-fields";
import { planTimesheetPagination } from "./timesheet-fill";

describe("timesheet field helpers", () => {
  it("maps row 30 date/hours to Text130–Text133", () => {
    assert.equal(dateFieldName(30), "Text130");
    assert.equal(totalHoursFieldName(30), "Text133");
    assert.equal(totalHoursFieldName(9), "Total hours_9");
    assert.equal(totalHoursFieldName(13), "Total hours_13");
    assert.equal(totalHoursFieldName(1), "total hours_1");
  });

  it("maps In Community radio odd names", () => {
    assert.equal(inCommunityFieldName(1), "undefined");
    assert.equal(inCommunityFieldName(23), "undefined_66");
    assert.equal(inCommunityFieldName(30), "undefined_86");
  });

  it("computes overflow page counts for >30 entries", () => {
    assert.equal(overflowPageCountForEntries(30), 0);
    assert.equal(overflowPageCountForEntries(31), 1);
    assert.equal(overflowPageCountForEntries(35), 1);
    assert.equal(overflowPageCountForEntries(36), 2);
    assert.deepEqual(planTimesheetPagination(36), {
      overflowPages: 2,
      totalPages: 9,
    });
  });

  it("maps overflow absolute rows from page-6 slots", () => {
    assert.equal(overflowAbsoluteRow(0, 0), 31);
    assert.equal(overflowAbsoluteRow(0, 4), 35);
    assert.equal(overflowAbsoluteRow(1, 0), 36);
  });

  it("renames page-6 template fields for copy 0", () => {
    const map = buildPage6RenameMap(0);
    assert.equal(map.get("Date_23"), "Date_31");
    assert.equal(map.get("Admin_27"), "Admin_35");
    assert.equal(map.get("Page Number_6"), "Page Number_ov1");
    assert.equal(map.get("undefined_66"), "InCommunity_31");
  });

  it("formats hours and dates without clock times on signatures", () => {
    assert.equal(formatHoursFromMinutes(90), "1.5");
    assert.equal(formatDisplayDate("2027-01-15"), "01/15/2027");
    assert.equal(formatSignatureDate("2027-01-15T18:22:00.000Z").length >= 8, true);
    assert.equal(formatSignatureDate("2027-01-15T18:22:00.000Z").includes(":"), false);
  });
});
