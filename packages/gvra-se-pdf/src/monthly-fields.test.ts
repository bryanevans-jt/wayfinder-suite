import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  employerEngagementFormKey,
  employerEngagementPdfFieldName,
  formatMonthlyReportDate,
  responsiblePersonFormKey,
  responsiblePersonPdfFieldName,
  MONTHLY_BARRIER_CHECKBOXES,
  MONTHLY_LEARNING_STYLE_CHECKBOXES,
} from "./monthly-fields";

describe("formatMonthlyReportDate", () => {
  it("formats ISO YMD as MM/DD/YYYY", () => {
    assert.equal(formatMonthlyReportDate("2027-01-15"), "01/15/2027");
  });
});

describe("employerEngagementPdfFieldName", () => {
  it("maps row 1 date to official PDF field", () => {
    assert.equal(employerEngagementPdfFieldName(1, "date"), "Date MoDayYrRow1");
    assert.equal(employerEngagementFormKey(1, "date"), "eeRow1Date");
  });

  it("maps row 3 business name", () => {
    assert.equal(employerEngagementPdfFieldName(3, "business"), "Name of BusinessRow3");
  });
});

describe("responsiblePersonPdfFieldName", () => {
  it("maps indices 1 and 10", () => {
    assert.equal(responsiblePersonPdfFieldName(1), "Responsible persons");
    assert.equal(responsiblePersonFormKey(10), "responsiblePersons10");
    assert.equal(responsiblePersonPdfFieldName(10), "Responsible persons_10");
  });
});

describe("checkbox field maps", () => {
  it("includes learning style and barrier PDF names", () => {
    assert.equal(MONTHLY_LEARNING_STYLE_CHECKBOXES.learningStyleVisual, "Visual Spatial");
    assert.equal(MONTHLY_BARRIER_CHECKBOXES.barrierChildcare, "Childcare needs");
  });
});