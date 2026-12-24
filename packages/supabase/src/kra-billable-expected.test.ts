import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  expectedBillableMinutesForClients,
  kraVsPayrollMinutesForExpectationHolder,
} from "./kra-billable-expected";

describe("expectedBillableMinutesForClients", () => {
  it("sums full monthly thresholds for each in-scope client on the holder", () => {
    // Mid-month handoff: only the current holder lists the client once.
    assert.equal(
      expectedBillableMinutesForClients([
        { thresholdHours: 10 },
        { thresholdHours: 10 },
        { thresholdHours: 10 },
      ]),
      30 * 60
    );
  });

  it("ignores non-positive thresholds", () => {
    assert.equal(
      expectedBillableMinutesForClients([
        { thresholdHours: 10 },
        { thresholdHours: 0 },
        { thresholdHours: -1 },
      ]),
      600
    );
  });
});

describe("kraVsPayrollMinutesForExpectationHolder", () => {
  it("KRA includes other specialists' hours when successor inherits; payroll stays self-only", () => {
    const split = kraVsPayrollMinutesForExpectationHolder({
      clientMonthTotalMinutes: 600,
      holderSelfMinutes: 120,
      successorInheritsClientMonthHours: true,
    });
    assert.equal(split.kraMinutes, 600);
    assert.equal(split.payrollSelfMinutes, 120);
  });

  it("KRA stays self-only when successor inherit is off; payroll still self-only", () => {
    const split = kraVsPayrollMinutesForExpectationHolder({
      clientMonthTotalMinutes: 600,
      holderSelfMinutes: 120,
      successorInheritsClientMonthHours: false,
    });
    assert.equal(split.kraMinutes, 120);
    assert.equal(split.payrollSelfMinutes, 120);
  });
});
