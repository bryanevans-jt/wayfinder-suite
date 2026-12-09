import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ASSIGNABLE_STAFF_ROLES,
  canActorAssignStaffRole,
  canCreateOrActivateClients,
  canManageTeamDirectory,
  isAssignableStaffRole,
  isSuperAdminOnlyAssignableRole,
} from "./roles";
import { canManageReferrals } from "./referral-intake";

describe("staff role assignment gates", () => {
  it("hides hr from assignable staff roles (enum role remains elsewhere)", () => {
    assert.equal(isAssignableStaffRole("hr"), false);
    assert.ok(!(ASSIGNABLE_STAFF_ROLES as readonly string[]).includes("hr"));
  });

  it("hides hospitality_specialist from assignable staff roles (retired)", () => {
    assert.equal(isAssignableStaffRole("hospitality_specialist"), false);
    assert.ok(
      !(ASSIGNABLE_STAFF_ROLES as readonly string[]).includes("hospitality_specialist")
    );
  });

  it("treats admin, super_admin, and operations_specialist as Super Admin–only assignable", () => {
    assert.equal(isSuperAdminOnlyAssignableRole("admin"), true);
    assert.equal(isSuperAdminOnlyAssignableRole("super_admin"), true);
    assert.equal(isSuperAdminOnlyAssignableRole("operations_specialist"), true);
    assert.equal(isAssignableStaffRole("admin"), false);
    // Surfaced in ASSIGNABLE for picker lists; grant still Super Admin–only via SUPER_ADMIN_ONLY check.
    assert.equal(isAssignableStaffRole("operations_specialist"), true);
  });

  it("allows only Super Admin to grant Admin, Super Admin, or Operations Specialist", () => {
    assert.equal(canActorAssignStaffRole("super_admin", "admin"), true);
    assert.equal(canActorAssignStaffRole("super_admin", "super_admin"), true);
    assert.equal(canActorAssignStaffRole("super_admin", "operations_specialist"), true);
    assert.equal(canActorAssignStaffRole("admin", "admin"), false);
    assert.equal(canActorAssignStaffRole("admin", "super_admin"), false);
    assert.equal(canActorAssignStaffRole("admin", "operations_specialist"), false);
    assert.equal(canActorAssignStaffRole("operations_specialist", "operations_specialist"), false);
  });

  it("allows Super Admin and Admin tier (non-elevated) to assign field/org roles", () => {
    assert.equal(canActorAssignStaffRole("super_admin", "es"), true);
    assert.equal(canActorAssignStaffRole("admin", "es"), true);
    assert.equal(canActorAssignStaffRole("operations_specialist", "es"), true);
    assert.equal(canActorAssignStaffRole("operations_specialist", "accountant"), true);
    assert.equal(canActorAssignStaffRole("admin", "accountant"), true);
    assert.equal(canActorAssignStaffRole("admin", "transition_director"), true);
    assert.equal(canActorAssignStaffRole("admin", "vocational_director"), true);
    assert.equal(canActorAssignStaffRole("operations_specialist", "admin"), false);
    assert.equal(canActorAssignStaffRole("operations_specialist", "super_admin"), false);
    assert.equal(canActorAssignStaffRole("supervisor", "es"), false);
  });

  it("lets Admin tier manage Team Directory (legacy HR Director retired)", () => {
    assert.equal(canManageTeamDirectory("admin"), true);
    assert.equal(canManageTeamDirectory("super_admin"), true);
    assert.equal(canManageTeamDirectory("operations_specialist"), true);
    assert.equal(canManageTeamDirectory("hr"), true);
    assert.equal(canManageTeamDirectory("es"), false);
  });
});

describe("canCreateOrActivateClients", () => {
  it("allows only super_admin, admin, and operations_specialist", () => {
    assert.equal(canCreateOrActivateClients("super_admin"), true);
    assert.equal(canCreateOrActivateClients("admin"), true);
    assert.equal(canCreateOrActivateClients("operations_specialist"), true);
  });

  it("denies HR even though HR can still view the referral queue", () => {
    assert.equal(canManageReferrals("hr"), true);
    assert.equal(canCreateOrActivateClients("hr"), false);
  });

  it("denies Accounts, hospitality, field, supervisors, and directors", () => {
    for (const role of [
      "accountant",
      "hospitality_specialist",
      "es",
      "transition_specialist",
      "supervisor",
      "transition_director",
      "vocational_director",
      "counselor",
      null,
      "",
    ]) {
      assert.equal(canCreateOrActivateClients(role), false, `expected deny for ${role}`);
    }
  });
});