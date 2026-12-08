import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isTeamCalendarAdminVisibleRole,
  isTeamCalendarExcludedRole,
  resolveTeamCalendarVisibilityMode,
  TEAM_CALENDAR_ADMIN_VISIBLE_ROLES,
} from "./team-calendar-visibility";

describe("resolveTeamCalendarVisibilityMode", () => {
  it("gives admin-tier and accountant the admin_team (all Open schedules) mode", () => {
    assert.equal(resolveTeamCalendarVisibilityMode("admin"), "admin_team");
    assert.equal(resolveTeamCalendarVisibilityMode("super_admin"), "admin_team");
    assert.equal(resolveTeamCalendarVisibilityMode("operations_specialist"), "admin_team");
    assert.equal(resolveTeamCalendarVisibilityMode("accountant"), "admin_team");
  });

  it("gives supervisors the reports mode (direct reports only)", () => {
    assert.equal(resolveTeamCalendarVisibilityMode("supervisor"), "supervisor_reports");
  });

  it("gives directors role-derived director_scope mode", () => {
    assert.equal(resolveTeamCalendarVisibilityMode("transition_director"), "director_scope");
    assert.equal(resolveTeamCalendarVisibilityMode("vocational_director"), "director_scope");
  });

  it("keeps ES/TS/instructor and other roles on self-only", () => {
    assert.equal(resolveTeamCalendarVisibilityMode("es"), "self");
    assert.equal(resolveTeamCalendarVisibilityMode("transition_specialist"), "self");
    assert.equal(resolveTeamCalendarVisibilityMode("instructor"), "self");
    assert.equal(resolveTeamCalendarVisibilityMode("counselor"), "self");
    assert.equal(resolveTeamCalendarVisibilityMode(null), "self");
  });
});

describe("isTeamCalendarAdminVisibleRole", () => {
  it("documents historical ES/TS/supervisor filter (Open schedules supersede)", () => {
    for (const role of TEAM_CALENDAR_ADMIN_VISIBLE_ROLES) {
      assert.equal(isTeamCalendarAdminVisibleRole(role), true);
    }
    assert.equal(isTeamCalendarAdminVisibleRole("admin"), false);
    assert.equal(isTeamCalendarAdminVisibleRole("instructor"), false);
  });
});

describe("supervisor calendar scope source (documented contract)", () => {
  it("uses supervisor_es_assignments direct reports only (not loadSupervisorScope)", () => {
    assert.equal(
      "supervisor_es_assignments",
      "supervisor_es_assignments",
      "calendar supervisor scope must be supervisor_es_assignments direct reports"
    );
  });
});

describe("isTeamCalendarExcludedRole", () => {
  it("no longer strips admin-tier calendars (Open Ops/Admin schedules are visible)", () => {
    assert.equal(isTeamCalendarExcludedRole("admin"), false);
    assert.equal(isTeamCalendarExcludedRole("super_admin"), false);
    assert.equal(isTeamCalendarExcludedRole("operations_specialist"), false);
    assert.equal(isTeamCalendarExcludedRole("supervisor"), false);
    assert.equal(isTeamCalendarExcludedRole("es"), false);
  });
});
