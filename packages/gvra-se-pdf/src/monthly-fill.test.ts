import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MONTHLY_TEXT_FIELD_MAP } from "./monthly-fill";
import { employerEngagementPdfFieldName } from "./monthly-fields";

describe("MONTHLY_TEXT_FIELD_MAP", () => {
  it("maps hoursOfCoaching to Direct Hours", () => {
    assert.equal(MONTHLY_TEXT_FIELD_MAP.hoursOfCoaching, "Direct Hours");
    assert.equal(MONTHLY_TEXT_FIELD_MAP.selfAdvocacy, "Self-Advocacy");
  });

  it("keeps separate ROI field from self-advocacy", () => {
    assert.equal(
      MONTHLY_TEXT_FIELD_MAP.releaseOfInformation,
      "Disclosure/Release of Information"
    );
    assert.notEqual(
      MONTHLY_TEXT_FIELD_MAP.releaseOfInformation,
      MONTHLY_TEXT_FIELD_MAP.selfAdvocacy
    );
  });
});

describe("employer engagement PDF names used by fill", () => {
  it("resolves next steps for row 2", () => {
    assert.equal(employerEngagementPdfFieldName(2, "nextSteps"), "Next StepsRow2");
  });
});