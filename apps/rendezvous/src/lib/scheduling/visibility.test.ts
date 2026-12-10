import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveTeamCalendarVisibilityMode } from "../team-calendar-visibility";

/**
 * Team Calendar visibility mirrors listTeamCalendarVisibleStaffUserIds.
 * Supervisor reports = direct reports from supervisor_es_assignments only.
 * Closed schedules are filtered out for team members (self always kept).
 */
function visibleStaffIds(opts: {
  viewer: { userId: string; role: string };
  /** Direct report IDs from supervisor_es_assignments.es_user_id. */
  supervisorDirectReportIds?: string[];
  /** Open-schedule staff IDs for admin_team mode. */
  openScheduleIds?: string[];
  /** Candidate IDs that have Open schedules (for supervisor/director filter). */
  openAmongCandidates?: string[];
}): string[] {
  const mode = resolveTeamCalendarVisibilityMode(opts.viewer.role);
  if (mode === "admin_team") {
    const open = opts.openScheduleIds ?? [];
    return Array.from(new Set([opts.viewer.userId, ...open]));
  }
  if (mode === "supervisor_reports") {
    const candidates = Array.from(
      new Set([opts.viewer.userId, ...(opts.supervisorDirectReportIds ?? [])])
    );
    const open = new Set(opts.openAmongCandidates ?? []);
    return candidates.filter((id) => id === opts.viewer.userId || open.has(id));
  }
  return [opts.viewer.userId];
}

describe("team calendar visibility rules", () => {
  it("admins see every Open schedule (any role), plus self", () => {
    const ids = visibleStaffIds({
      viewer: { userId: "admin-1", role: "admin" },
      openScheduleIds: ["es-1", "ops-1", "acct-1", "instructor-1"],
    });
    assert.deepEqual(
      ids.sort(),
      ["admin-1", "acct-1", "es-1", "instructor-1", "ops-1"].sort()
    );
  });

  it("operations_specialist and accountant use admin_team Open-schedule browse", () => {
    assert.equal(resolveTeamCalendarVisibilityMode("operations_specialist"), "admin_team");
    assert.equal(resolveTeamCalendarVisibilityMode("accountant"), "admin_team");
  });

  it("super_admins use the same admin team visibility", () => {
    assert.equal(resolveTeamCalendarVisibilityMode("super_admin"), "admin_team");
  });

  it("supervisors see self + Open direct reports only", () => {
    assert.deepEqual(
      visibleStaffIds({
        viewer: { userId: "sup-1", role: "supervisor" },
        supervisorDirectReportIds: ["es-1", "es-closed", "ts-assigned"],
        openAmongCandidates: ["es-1", "ts-assigned"],
      }).sort(),
      ["sup-1", "es-1", "ts-assigned"].sort()
    );
  });

  it("does not include office-shared TS/instructors without an assignment row", () => {
    assert.deepEqual(
      visibleStaffIds({
        viewer: { userId: "sup-1", role: "supervisor" },
        supervisorDirectReportIds: ["es-1"],
        openAmongCandidates: ["es-1"],
      }).sort(),
      ["sup-1", "es-1"].sort()
    );
  });

  it("specialists see only themselves", () => {
    assert.deepEqual(
      visibleStaffIds({ viewer: { userId: "es-1", role: "es" } }),
      ["es-1"]
    );
    assert.deepEqual(
      visibleStaffIds({
        viewer: { userId: "ts-1", role: "transition_specialist" },
      }),
      ["ts-1"]
    );
  });

  it("inactive team members are dropped from Open-schedule browse (keep viewer)", () => {
    const openIncludingInactive = ["es-1", "bc11c877-inactive", "ops-1"];
    const active = new Set(["es-1", "ops-1", "admin-1"]);
    const viewerUserId = "admin-1";
    const retained = Array.from(new Set([viewerUserId, ...openIncludingInactive])).filter(
      (id) => active.has(id) || id === viewerUserId
    );
    assert.deepEqual(retained.sort(), ["admin-1", "es-1", "ops-1"].sort());
    assert.ok(!retained.includes("bc11c877-inactive"));
  });
});
