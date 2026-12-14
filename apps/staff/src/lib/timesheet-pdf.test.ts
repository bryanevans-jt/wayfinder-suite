import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EsTimeEntryRow } from "@/lib/es-time-data";
import { sanitizePdfWinAnsiText } from "@/lib/pdf-winansi";
import { buildClientTimesheetPdfWithLayout } from "./timesheet-pdf";

function sampleEntry(
  index: number,
  overrides: Partial<EsTimeEntryRow> = {}
): EsTimeEntryRow {
  const day = String((index % 28) + 1).padStart(2, "0");
  return {
    id: `entry-${index}`,
    es_user_id: "es-1",
    client_id: "client-1",
    client_name: "Sample Client",
    activity_type_id: "act-1",
    activity_code: "JC",
    activity_name: "Job Coaching",
    activity_category: "direct",
    counts_toward_client_billable: true,
    service_date: `2026-11-${day}`,
    duration_minutes: 30 + (index % 5) * 15,
    duration_hours: "0.50",
    client_billable_hours: "0.50",
    service_start_at: `2026-11-${day}T14:00:00.000Z`,
    service_end_at: `2026-11-${day}T14:30:00.000Z`,
    created_at: `2026-11-${day}T15:00:00.000Z`,
    narrative: `Session notes for entry ${index}.`,
    linked_source_type: null,
    status: "approved",
    flags: {},
    ...overrides,
  };
}

describe("buildClientTimesheetPdfWithLayout", () => {
  it("paginates many entries onto multiple pages and draws every entry", async () => {
    const entries = Array.from({ length: 55 }, (_, i) =>
      sampleEntry(i, {
        narrative:
          "Long narrative that wraps across several lines so row height grows and forces pagination across pages of the timesheet export for vocational services documentation.",
      })
    );
    const totalMinutes = entries.reduce((sum, e) => sum + e.duration_minutes, 0);

    const { bytes, layout } = await buildClientTimesheetPdfWithLayout({
      clientName: "Sample Client",
      esName: "Specialist Name",
      weekStart: "2026-11-01",
      weekEnd: "2026-11-30",
      periodLabel: "November 2026",
      entries,
      approvedAt: "2026-12-01T18:00:00.000Z",
      approvedByName: "Supervisor Name",
      publicDir: "/tmp/does-not-exist-logos",
    });

    assert.ok(bytes.byteLength > 500);
    assert.equal(bytes[0], 0x25);
    assert.ok(layout.pageCount > 1);
    assert.equal(layout.entryRowCount, entries.length);
    assert.equal(layout.totalMinutes, totalMinutes);
    assert.match(layout.totalHoursLabel, /Total for client:/);

    const entryRows = layout.rows.filter((r) => r.kind === "entry");
    assert.equal(entryRows.length, entries.length);
    const drawnIds = new Set(entryRows.map((r) => r.entryId));
    for (const entry of entries) {
      assert.ok(drawnIds.has(entry.id), `missing ${entry.id}`);
    }

    const pageIndexes = new Set(layout.rows.map((r) => r.pageIndex));
    assert.equal(pageIndexes.size, layout.pageCount);
    for (let p = 0; p < layout.pageCount; p += 1) {
      assert.ok(pageIndexes.has(p), `missing page index ${p}`);
    }
  });

  it("fits more short single-line entries on the first page with compact typography", async () => {
    const entries = Array.from({ length: 28 }, (_, i) => sampleEntry(i));
    const { layout } = await buildClientTimesheetPdfWithLayout({
      clientName: "Sample Client",
      esName: "Specialist Name",
      weekStart: "2026-11-01",
      weekEnd: "2026-11-30",
      periodLabel: "November 2026",
      entries,
      approvedAt: null,
      approvedByName: null,
      publicDir: "/tmp/does-not-exist-logos",
    });

    const page0Entries = layout.rows.filter((r) => r.kind === "entry" && r.pageIndex === 0);
    assert.ok(
      page0Entries.length >= 18,
      `expected denser first page, got ${page0Entries.length} entries`
    );
    assert.equal(layout.entryRowCount, entries.length);
  });

  it("keeps horizontal dividers outside row text baselines", async () => {
    const entries = [
      sampleEntry(0, {
        narrative:
          "First wrapping line of narrative text for divider clearance checks on the timesheet PDF layout.",
      }),
      sampleEntry(1, {
        narrative: "Short note.",
      }),
    ];

    const { layout } = await buildClientTimesheetPdfWithLayout({
      clientName: "Sample Client",
      esName: "Specialist Name",
      weekStart: "2026-11-01",
      weekEnd: "2026-11-07",
      entries,
      approvedAt: null,
      approvedByName: null,
      publicDir: "/tmp/does-not-exist-logos",
    });

    for (const row of layout.rows.filter((r) => r.kind === "entry" || r.kind === "column_header")) {
      assert.ok(row.topY > row.firstTextBaseline, "top divider must be above first baseline");
      assert.ok(row.lastTextBaseline > row.bottomY, "bottom divider must be below last baseline");
      assert.ok(row.firstTextBaseline >= row.lastTextBaseline);
    }
  });

  it("wraps long narratives without overlapping neighboring row text bounds", async () => {
    const entries = [
      sampleEntry(0, {
        narrative:
          "Very long narrative content intended to wrap onto multiple lines within the narrative column without colliding with the next row of time entries on the timesheet PDF.",
      }),
      sampleEntry(1, {
        narrative: "Follow-up note on a second row.",
      }),
    ];

    const { layout } = await buildClientTimesheetPdfWithLayout({
      clientName: "Sample Client",
      esName: "Specialist Name",
      weekStart: "2026-11-01",
      weekEnd: "2026-11-07",
      entries,
      approvedAt: null,
      approvedByName: null,
      publicDir: "/tmp/does-not-exist-logos",
    });

    const entryRows = layout.rows.filter((r) => r.kind === "entry");
    assert.equal(entryRows.length, 2);
    assert.ok(entryRows[0].bottomY >= entryRows[1].topY - 0.01);
    assert.ok(entryRows[0].lastTextBaseline > entryRows[1].firstTextBaseline);
  });

  it("does not throw when entries include non-WinAnsi characters", async () => {
    const entries = [
      sampleEntry(0, {
        activity_name: "Coaching → Follow-up",
        narrative: "Spoke with mom — “schedule” coaching 😀 next week.",
      }),
    ];

    const { bytes, layout } = await buildClientTimesheetPdfWithLayout({
      clientName: "Sample Client → Arrow",
      esName: "Specialist “Name”",
      weekStart: "2026-11-01",
      weekEnd: "2026-11-07",
      entries,
      approvedAt: null,
      approvedByName: null,
      publicDir: "/tmp/does-not-exist-logos",
    });

    assert.ok(bytes.byteLength > 400);
    assert.equal(layout.entryRowCount, 1);
    assert.equal(sanitizePdfWinAnsiText("a → b"), "a to b");
  });
});
