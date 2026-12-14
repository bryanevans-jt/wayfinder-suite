import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  contactLogTimelineBilledHours,
  formatContactLogBilledHoursLabel,
  mapContactLogTimelineBilledHours,
} from "./contact-log-billed-hours";

describe("contactLogTimelineBilledHours", () => {
  it("rounds to nearest half hour like IJP billing lines", () => {
    assert.equal(
      contactLogTimelineBilledHours({
        linked_source_id: "log-1",
        duration_minutes: 75,
        status: "approved",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      }),
      1.5
    );
    assert.equal(
      contactLogTimelineBilledHours({
        linked_source_id: "log-1",
        duration_minutes: 60,
        status: "submitted",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      }),
      1
    );
  });

  it("includes submitted entries (same as authorization billed hours)", () => {
    assert.equal(
      contactLogTimelineBilledHours({
        linked_source_id: "log-1",
        duration_minutes: 90,
        status: "submitted",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      }),
      1.5
    );
  });

  it("excludes drafts, rejected, non-billable activity, and notes-only missing entry", () => {
    assert.equal(
      contactLogTimelineBilledHours({
        linked_source_id: "log-1",
        duration_minutes: 60,
        status: "draft",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      }),
      null
    );
    assert.equal(
      contactLogTimelineBilledHours({
        linked_source_id: "log-1",
        duration_minutes: 60,
        status: "rejected",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      }),
      null
    );
    assert.equal(
      contactLogTimelineBilledHours({
        linked_source_id: "log-1",
        duration_minutes: 60,
        status: "approved",
        service_activity_types: {
          code: "JT-ACT-040",
          counts_toward_client_billable: false,
        },
      }),
      null
    );
    assert.equal(contactLogTimelineBilledHours(null), null);
    assert.equal(contactLogTimelineBilledHours(undefined), null);
  });

  it("excludes zero after rounding", () => {
    assert.equal(
      contactLogTimelineBilledHours({
        linked_source_id: "log-1",
        duration_minutes: 14,
        status: "approved",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      }),
      null
    );
  });
});

describe("mapContactLogTimelineBilledHours", () => {
  it("maps only displayable linked entries by contact log id", () => {
    const map = mapContactLogTimelineBilledHours([
      {
        linked_source_id: "a",
        duration_minutes: 75,
        status: "approved",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      },
      {
        linked_source_id: "b",
        duration_minutes: 60,
        status: "draft",
        service_activity_types: { code: "JT-ACT-001", counts_toward_client_billable: true },
      },
      {
        linked_source_id: "c",
        duration_minutes: 30,
        status: "submitted",
        service_activity_types: {
          code: "JT-ACT-040",
          counts_toward_client_billable: false,
        },
      },
    ]);
    assert.deepEqual([...map.entries()], [["a", 1.5]]);
  });
});

describe("formatContactLogBilledHoursLabel", () => {
  it("uses singular hour and half-hour precision", () => {
    assert.equal(formatContactLogBilledHoursLabel(1), "1 hr billed");
    assert.equal(formatContactLogBilledHoursLabel(1.5), "1.5 hrs billed");
    assert.equal(formatContactLogBilledHoursLabel(2), "2 hrs billed");
  });
});
