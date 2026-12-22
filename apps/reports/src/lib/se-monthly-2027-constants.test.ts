import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gvraSeDatesOfServiceFromMonthKey } from "./gvra-se-timesheet-autofill";
import {
  GVRA_SE_LOCKED_PROVIDER_NAME,
  SE_MONTHLY_2027_DEFAULT_MODEL,
  SE_MONTHLY_2027_RECALL_EXCLUDE,
  isClientNameFieldEditable,
  isProviderNameFieldLocked,
  modelOptionIsChecked,
} from "./se-monthly-2027-constants";

describe("gvraSeDatesOfServiceFromMonthKey (SE monthly date range)", () => {
  it("returns MM/DD/YYYY - MM/DD/YYYY for service month", () => {
    assert.equal(gvraSeDatesOfServiceFromMonthKey("2027-01"), "01/01/2027 - 01/31/2027");
    assert.equal(gvraSeDatesOfServiceFromMonthKey("2027-02"), "02/01/2027 - 02/28/2027");
  });
});

describe("SE monthly 2027 form field locks", () => {
  it("keeps provider locked and participant editable", () => {
    assert.equal(isProviderNameFieldLocked("seProviderName"), true);
    assert.equal(isProviderNameFieldLocked("jobSeekerName"), false);
    assert.equal(isClientNameFieldEditable("jobSeekerName"), true);
    assert.equal(GVRA_SE_LOCKED_PROVIDER_NAME, "Joshua Tree Service Group");
  });
});

describe("modelOptionIsChecked", () => {
  it("parses combined model string", () => {
    assert.equal(modelOptionIsChecked("Traditional, IPS", "IPS"), true);
    assert.equal(modelOptionIsChecked("Customized Supported Employment", "Traditional"), false);
  });

  it("defaults Traditional on open and excludes model from recall", () => {
    assert.equal(SE_MONTHLY_2027_DEFAULT_MODEL, "Traditional");
    assert.equal(modelOptionIsChecked(SE_MONTHLY_2027_DEFAULT_MODEL, "Traditional"), true);
    assert.ok(SE_MONTHLY_2027_RECALL_EXCLUDE.includes("model"));
  });
});