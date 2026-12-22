import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EndedAuthorizationRow } from "@wayfinder/supabase/ended-authorizations-data";
import {
  buildEndedAuthorizationsPdf,
  sanitizePdfWinAnsiText,
} from "./ended-authorizations-pdf";

function sampleRow(overrides: Partial<EndedAuthorizationRow> = {}): EndedAuthorizationRow {
  return {
    authorizationId: "auth-1",
    clientId: "client-1",
    clientName: "Sample Client",
    serviceId: "svc-1",
    serviceName: "Job Coaching",
    authorizationNumber: "A-100",
    startDate: "2025-01-01",
    endDate: "2025-06-30",
    daysSinceEnded: 12,
    daysUntilEnding: null,
    approvedHours: 40,
    billedHours: 12.5,
    remainingHours: 27.5,
    totalHoursServedMinutes: 90,
    specialistUserId: "es-1",
    specialistName: "Specialist Name",
    officeId: "office-1",
    officeName: "Atlanta",
    counselorId: "c-1",
    counselorName: "Counselor Name",
    counselorEmail: "counselor@example.com",
    hidden: false,
    renewalRequested: true,
    renewalRequestedAt: "2025-07-01T15:00:00.000Z",
    renewalRequestedByName: "Staff Name",
    ...overrides,
  };
}

describe("sanitizePdfWinAnsiText", () => {
  it("replaces the date-range arrow and keeps WinAnsi punctuation", () => {
    assert.equal(sanitizePdfWinAnsiText("2025-01-01 → 2025-06-30"), "2025-01-01 to 2025-06-30");
    assert.equal(sanitizePdfWinAnsiText("Yes · Staff — note"), "Yes · Staff — note");
  });

  it("replaces characters Helvetica cannot encode", () => {
    assert.equal(sanitizePdfWinAnsiText("Hello 😀 world"), "Hello ? world");
    assert.equal(sanitizePdfWinAnsiText("α β"), "? ?");
  });
});

describe("buildEndedAuthorizationsPdf", () => {
  it("builds a PDF with dates and non-WinAnsi characters without throwing", async () => {
    const rows = [
      sampleRow({
        clientName: "Client → Arrow",
        specialistName: "Specialist 😊",
        officeName: "Office · Midtown",
        counselorName: "Counselor — Lead",
        serviceName: "SE → Job Coaching",
      }),
      sampleRow({
        authorizationId: "auth-2",
        clientId: "client-2",
        clientName: "Second Client",
        startDate: "2024-11-01",
        endDate: "2025-01-15",
        daysSinceEnded: 40,
        renewalRequested: false,
        renewalRequestedAt: null,
        renewalRequestedByName: null,
        serviceName: "Individual Job Placement",
        totalHoursServedMinutes: 75,
      }),
    ];

    const bytes = await buildEndedAuthorizationsPdf({
      title: "Ended Authorizations",
      subtitle: "As of 2025-07-15 (America/New_York) · Grouped by all · 2 row(s)",
      groupBy: "all",
      rows,
      publicDir: "/tmp/does-not-exist-logos",
    });

    assert.ok(bytes.byteLength > 500);
    assert.equal(bytes[0], 0x25); // %
    assert.equal(bytes[1], 0x50); // P
    assert.equal(bytes[2], 0x44); // D
    assert.equal(bytes[3], 0x46); // F
  });

  it("builds a PDF that includes Total Hours Served rows without throwing", async () => {
    const bytes = await buildEndedAuthorizationsPdf({
      title: "Ended Authorizations",
      subtitle: "As of 2026-12-22",
      groupBy: "all",
      rows: [
        sampleRow({
          serviceName: "Traditional Supported Employment",
          totalHoursServedMinutes: 75,
        }),
        sampleRow({
          authorizationId: "auth-ijp",
          clientId: "client-ijp",
          serviceName: "Individual Job Placement",
          totalHoursServedMinutes: 90,
        }),
        sampleRow({
          authorizationId: "auth-wrt",
          clientId: "client-wrt",
          serviceName: "Workplace Readiness Training",
          totalHoursServedMinutes: 10,
        }),
      ],
      publicDir: "/tmp/does-not-exist-logos",
    });
    assert.ok(bytes.byteLength > 800);
    assert.equal(Buffer.from(bytes.subarray(0, 4)).toString("ascii"), "%PDF");
  });
});
