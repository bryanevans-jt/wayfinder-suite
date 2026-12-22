import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  JTSG_VMR_SERVICE_PROVIDED_OPTIONS,
  isJtsgVmrServiceProvidedOption,
  mapToJtsgVmrServiceProvided,
} from "./jtsg-vmr-service-provided";

describe("JTSG VMR Service Provided options", () => {
  it("exposes exactly the three Bryan-approved labels", () => {
    assert.deepEqual([...JTSG_VMR_SERVICE_PROVIDED_OPTIONS], [
      "Individual Job Placement",
      "Workplace Readiness Training",
      "Job Coaching",
    ]);
  });

  it("maps Wayfinder names and abbreviations onto options", () => {
    assert.equal(mapToJtsgVmrServiceProvided("IJP"), "Individual Job Placement");
    assert.equal(
      mapToJtsgVmrServiceProvided("Individual Job Placement (GA)"),
      "Individual Job Placement"
    );
    assert.equal(mapToJtsgVmrServiceProvided("WRT"), "Workplace Readiness Training");
    assert.equal(
      mapToJtsgVmrServiceProvided("Workplace Readiness Training (GA)"),
      "Workplace Readiness Training"
    );
    assert.equal(
      mapToJtsgVmrServiceProvided("Work Readiness Training"),
      "Workplace Readiness Training"
    );
    assert.equal(mapToJtsgVmrServiceProvided("Job Coaching (GA)"), "Job Coaching");
  });

  it("leaves non-VMR services and blanks unselected", () => {
    assert.equal(mapToJtsgVmrServiceProvided(""), "");
    assert.equal(mapToJtsgVmrServiceProvided(null), "");
    assert.equal(mapToJtsgVmrServiceProvided("Traditional Supported Employment"), "");
    assert.equal(mapToJtsgVmrServiceProvided("Customized Supported Employment"), "");
    assert.equal(mapToJtsgVmrServiceProvided("PTS Job Preparation"), "");
    assert.equal(mapToJtsgVmrServiceProvided("PTS Job Placement"), "");
  });

  it("recognizes exact option values", () => {
    assert.equal(isJtsgVmrServiceProvidedOption("Individual Job Placement"), true);
    assert.equal(isJtsgVmrServiceProvidedOption("IJP"), false);
  });
});
