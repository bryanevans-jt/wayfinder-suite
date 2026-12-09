import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAccessPreEtsAccounts,
  canManagePreEtsSetup,
  canViewPreEtsHr,
} from "./pre-ets-settings";
import {
  canApproveStaffPto,
  canManageStaffPtoSettings,
} from "./staff-pto-shared";
import { canAccessIntakeBilling, canManageIntakeBilling } from "./intake-billing";
import { canManageReferrals } from "./referral-intake";
import {
  canCreateOrActivateClients,
  canExecuteHospitalityIntakeOps,
  canLogHospitalityCheckIns,
  canManageTeamDirectory,
  canOverseeFormalReportSubmissions,
  canViewClientProfiles,
  isAdminTierRole,
  isAssignableStaffRole,
  roleDisplayName,
  staffHomePath,
} from "./roles";

const SETTINGS = { module_enabled: true, enabled_roles: ["operations_specialist", "admin", "hr", "accountant", "supervisor"] };

describe("hr phase-out: legacy hr maps to admin tier", () => {
  it("treats hr as admin tier without making it assignable", () => {
    assert.equal(isAdminTierRole("hr"), true);
    assert.equal(isAssignableStaffRole("hr"), false);
    assert.equal(isAssignableStaffRole("hospitality_specialist"), false);
  });

  it("grants ops every former hr capability (and hr via mapping)", () => {
    for (const role of ["operations_specialist", "hr", "admin"] as const) {
      assert.equal(canViewClientProfiles(role), true, role);
      assert.equal(canManageReferrals(role), true, role);
      assert.equal(canExecuteHospitalityIntakeOps(role), true, role);
      assert.equal(canOverseeFormalReportSubmissions(role), true, role);
      assert.equal(canManageTeamDirectory(role), true, role);
      assert.equal(canApproveStaffPto(role), true, role);
      assert.equal(canManageStaffPtoSettings(role), true, role);
      assert.equal(canAccessIntakeBilling(role), true, role);
      assert.equal(canManageIntakeBilling(role), true, role);
      assert.equal(canCreateOrActivateClients(role), true, role);
      assert.equal(canViewPreEtsHr(role, SETTINGS), true, role);
      assert.equal(canManagePreEtsSetup(role, SETTINGS), true, role);
      assert.equal(canAccessPreEtsAccounts(role, SETTINGS), true, role);
    }
  });

  it("keeps Team Hospitality specialist features without elevated create", () => {
    assert.equal(canExecuteHospitalityIntakeOps("hospitality_specialist"), true);
    assert.equal(canLogHospitalityCheckIns("hospitality_specialist"), true);
    assert.equal(canCreateOrActivateClients("hospitality_specialist"), false);
    assert.equal(canManageReferrals("hospitality_specialist"), false);
  });

  it("uses non-HR-Director display labels and ops home for legacy hr", () => {
    assert.equal(roleDisplayName("hr"), "Operations (legacy)");
    assert.equal(roleDisplayName("hospitality_specialist"), "Team Hospitality");
    assert.equal(staffHomePath("hr"), "/dashboard/admin");
    assert.ok(!roleDisplayName("hr").includes("HR Director"));
    assert.ok(!roleDisplayName("hospitality_specialist").includes("Hospitality Specialist"));
  });
});
