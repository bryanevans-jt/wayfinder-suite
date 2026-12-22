import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GVRA_SE_ACTIVITY_CATEGORIES,
  GVRA_SE_ACTIVITY_CATEGORY_LABELS,
  GVRA_SE_EFFECTIVE_MONTH,
  gvraSeActivityCategoryLabel,
  isGvraSeActivityCategory,
  isGvraSeFormsEffective,
  parseGvraSeActivityCategories,
  parseNullableBoolean,
  validateGvraSeActivityCategories,
} from "./gvra-se-activity";

describe("gvra-se-activity", () => {
  it("exposes stable slug catalog and labels", () => {
    assert.equal(GVRA_SE_EFFECTIVE_MONTH, "2027-01-01");
    assert.ok(GVRA_SE_ACTIVITY_CATEGORIES.includes("resume_building"));
    assert.ok(GVRA_SE_ACTIVITY_CATEGORIES.includes("other"));
    assert.equal(GVRA_SE_ACTIVITY_CATEGORY_LABELS.interview_prep, "Interview/prep");
    assert.equal(GVRA_SE_ACTIVITY_CATEGORY_LABELS.applications, "Application(s)");
    assert.equal(
      GVRA_SE_ACTIVITY_CATEGORY_LABELS.extended_support_coordination,
      "Extended Support Coordination"
    );
  });

  it("recognizes known category slugs only", () => {
    assert.equal(isGvraSeActivityCategory("job_coaching"), true);
    assert.equal(isGvraSeActivityCategory("Job Coaching"), false);
    assert.equal(isGvraSeActivityCategory(""), false);
    assert.equal(gvraSeActivityCategoryLabel("admin"), "Admin");
    assert.equal(gvraSeActivityCategoryLabel("unknown_slug"), "unknown_slug");
  });

  it("gates forms on the January 2027 effective month", () => {
    assert.equal(isGvraSeFormsEffective("2026-12-31"), false);
    assert.equal(isGvraSeFormsEffective("2027-01-01"), true);
    assert.equal(isGvraSeFormsEffective("2027-01"), true);
    assert.equal(isGvraSeFormsEffective("2027-06-15"), true);
    assert.equal(isGvraSeFormsEffective(null), false);
    assert.equal(isGvraSeFormsEffective("not-a-date"), false);
  });

  it("parses and dedupes category lists in catalog order", () => {
    assert.deepEqual(
      parseGvraSeActivityCategories(["other", "admin", "other", "bogus", "discovery"]),
      ["discovery", "admin", "other"]
    );
    assert.deepEqual(parseGvraSeActivityCategories("resume_building, interview_prep"), [
      "resume_building",
      "interview_prep",
    ]);
    assert.deepEqual(parseGvraSeActivityCategories(null), []);
  });

  it("validates Other description rules", () => {
    const okEmpty = validateGvraSeActivityCategories({ categories: [] });
    assert.equal(okEmpty.ok, true);
    assert.deepEqual(okEmpty.categories, []);
    assert.equal(okEmpty.other, null);

    const okOther = validateGvraSeActivityCategories({
      categories: ["other", "admin"],
      other: "  Travel coordination  ",
    });
    assert.equal(okOther.ok, true);
    assert.deepEqual(okOther.categories, ["admin", "other"]);
    assert.equal(okOther.other, "Travel coordination");

    const missingOther = validateGvraSeActivityCategories({
      categories: ["other"],
      other: "   ",
    });
    assert.equal(missingOther.ok, false);
    assert.match(missingOther.error ?? "", /Other GVRA activity/i);

    const strayOther = validateGvraSeActivityCategories({
      categories: ["admin"],
      other: "should not appear",
    });
    assert.equal(strayOther.ok, false);
    assert.match(strayOther.error ?? "", /only used when Other/i);
  });

  it("parses nullable boolean form values", () => {
    assert.equal(parseNullableBoolean(undefined), undefined);
    assert.equal(parseNullableBoolean(null), null);
    assert.equal(parseNullableBoolean(""), null);
    assert.equal(parseNullableBoolean(true), true);
    assert.equal(parseNullableBoolean("yes"), true);
    assert.equal(parseNullableBoolean("no"), false);
    assert.equal(parseNullableBoolean("0"), false);
    assert.equal(parseNullableBoolean("maybe"), undefined);
  });
});
