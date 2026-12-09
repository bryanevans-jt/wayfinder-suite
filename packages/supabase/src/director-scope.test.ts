import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  directorCanMutateCasework,
  directorMayEditClientCasework,
  directorVisibleStaffRoles,
  isDirectorAllowedStaffPath,
  isDirectorBlockedStaffPath,
  isDirectorMutationAllowedPath,
  isDirectorVisibleStaffRole,
  isReadOnlySafeHttpMethod,
  vocationalDirectorMaySeeClient,
} from "./director-scope";
import {
  canAssignClientEs,
  canWriteStaffOnlyClientNotes,
  isDirectorRole,
  isReadOnlyStaffRole,
  roleDisplayName,
  staffHomePath,
} from "./roles";

describe("director role helpers", () => {
  it("still flags directors as read-only for broad admin exclusions", () => {
    assert.equal(isDirectorRole("transition_director"), true);
    assert.equal(isDirectorRole("vocational_director"), true);
    assert.equal(isReadOnlyStaffRole("transition_director"), true);
    assert.equal(isReadOnlyStaffRole("vocational_director"), true);
    assert.equal(isReadOnlyStaffRole("supervisor"), false);
  });

  it("maps role-derived staff scope including TS for vocational directors", () => {
    assert.deepEqual(
      [...directorVisibleStaffRoles("transition_director")].sort(),
      ["instructor", "supervisor", "transition_specialist"].sort()
    );
    assert.deepEqual(
      [...directorVisibleStaffRoles("vocational_director")].sort(),
      ["es", "supervisor", "transition_specialist"].sort()
    );
    assert.equal(
      isDirectorVisibleStaffRole("transition_director", "instructor"),
      true
    );
    assert.equal(isDirectorVisibleStaffRole("transition_director", "es"), false);
    assert.equal(isDirectorVisibleStaffRole("vocational_director", "es"), true);
    assert.equal(
      isDirectorVisibleStaffRole("vocational_director", "transition_specialist"),
      true
    );
    // Supervisors report to both directors.
    assert.equal(isDirectorVisibleStaffRole("transition_director", "supervisor"), true);
    assert.equal(isDirectorVisibleStaffRole("vocational_director", "supervisor"), true);
  });

  it("allows casework mutations for directors while keeping admin exclusions", () => {
    assert.equal(directorCanMutateCasework("transition_director"), true);
    assert.equal(directorCanMutateCasework("vocational_director"), true);
    assert.equal(directorCanMutateCasework("supervisor"), true);
    assert.equal(canAssignClientEs("transition_director"), true);
    assert.equal(canAssignClientEs("vocational_director"), true);
    assert.equal(canWriteStaffOnlyClientNotes("vocational_director"), true);
  });

  it("blocks admin-only paths and allows oversight paths", () => {
    assert.equal(isDirectorBlockedStaffPath("/dashboard/admin"), true);
    assert.equal(isDirectorBlockedStaffPath("/dashboard/super-admin/users"), true);
    assert.equal(isDirectorBlockedStaffPath("/dashboard/ijp-billing"), true);
    assert.equal(isDirectorBlockedStaffPath("/dashboard/exports"), true);
    assert.equal(isDirectorBlockedStaffPath("/api/exports"), true);
    assert.equal(isDirectorBlockedStaffPath("/api/exports/billable"), true);
    assert.equal(isDirectorBlockedStaffPath("/api/exports/client-activity-report"), false);
    assert.equal(isDirectorBlockedStaffPath("/api/portal/users"), true);
    assert.equal(
      isDirectorAllowedStaffPath("/dashboard/clients", "transition_director"),
      true
    );
    assert.equal(
      isDirectorAllowedStaffPath("/dashboard/pre-ets", "transition_director"),
      true
    );
    assert.equal(
      isDirectorAllowedStaffPath("/dashboard/pre-ets", "vocational_director"),
      false
    );
    assert.equal(
      isDirectorAllowedStaffPath("/dashboard/admin", "vocational_director"),
      false
    );
    assert.equal(
      isDirectorAllowedStaffPath("/api/portal/assignments", "vocational_director"),
      true
    );
    assert.equal(
      isDirectorAllowedStaffPath("/api/exports/client-activity-report", "vocational_director"),
      true
    );
    assert.equal(
      isDirectorAllowedStaffPath("/api/exports/billable", "vocational_director"),
      false
    );
  });

  it("uses division-aware mutation allow-lists", () => {
    assert.equal(
      isDirectorMutationAllowedPath("/api/clients/x/profile", "vocational_director"),
      true
    );
    assert.equal(
      isDirectorMutationAllowedPath("/api/portal/assignments", "vocational_director"),
      true
    );
    assert.equal(
      isDirectorMutationAllowedPath("/api/pre-ets/staff-assignments", "vocational_director"),
      false
    );
    assert.equal(
      isDirectorMutationAllowedPath("/api/pre-ets/staff-assignments", "transition_director"),
      true
    );
    assert.equal(
      isDirectorMutationAllowedPath("/api/admin/users", "transition_director"),
      false
    );
    assert.equal(
      isDirectorMutationAllowedPath("/api/portal/users", "vocational_director"),
      false
    );
  });

  it("treats only safe HTTP methods as read-only allowed", () => {
    assert.equal(isReadOnlySafeHttpMethod("GET"), true);
    assert.equal(isReadOnlySafeHttpMethod("POST"), false);
    assert.equal(isReadOnlySafeHttpMethod("PATCH"), false);
    assert.equal(isReadOnlySafeHttpMethod("DELETE"), false);
  });

  it("homes directors on /dashboard/director with clear labels", () => {
    assert.equal(staffHomePath("transition_director"), "/dashboard/director");
    assert.equal(staffHomePath("vocational_director"), "/dashboard/director");
    assert.equal(
      roleDisplayName("transition_director"),
      "Director of Transition Services"
    );
    assert.equal(
      roleDisplayName("vocational_director"),
      "Director of Development & Vocational Services"
    );
  });

  it("evaluates transition director client edit scope from assignee roles", () => {
    assert.equal(
      directorMayEditClientCasework({
        directorRole: "vocational_director",
        assigneeRoles: [],
      }),
      true
    );
    assert.equal(
      directorMayEditClientCasework({
        directorRole: "transition_director",
        assigneeRoles: ["es"],
      }),
      false
    );
    assert.equal(
      directorMayEditClientCasework({
        directorRole: "transition_director",
        assigneeRoles: ["transition_specialist"],
      }),
      true
    );
    assert.equal(
      directorMayEditClientCasework({
        directorRole: "transition_director",
        assigneeRoles: [],
        supervisorRole: "supervisor",
      }),
      true
    );
  });

  it("hides discarded and demo clients from vocational directors (archived still ok)", () => {
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "active", isDemo: false }),
      true
    );
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "active", isDemo: null }),
      true
    );
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "Discarded", isDemo: false }),
      false
    );
    assert.equal(
      vocationalDirectorMaySeeClient({ intakeStatus: "active", isDemo: true }),
      false
    );
    assert.equal(
      directorMayEditClientCasework({
        directorRole: "vocational_director",
        assigneeRoles: [],
        intakeStatus: "discarded",
        isDemo: false,
      }),
      false
    );
    assert.equal(
      directorMayEditClientCasework({
        directorRole: "vocational_director",
        assigneeRoles: [],
        intakeStatus: "active",
        isDemo: true,
      }),
      false
    );
  });
});
