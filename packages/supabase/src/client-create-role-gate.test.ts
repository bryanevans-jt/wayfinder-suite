import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canCreateOrActivateClients } from "./roles";
import { canAddClientAuthorization } from "./referral-authorization-fields";
import { canLinkPriorEnrollment } from "./prior-enrollment-link";
import { canManageReferrals } from "./referral-intake";

/**
 * Documents which staff paths may create / activate clients vs renew / link-only paths.
 * Public inbound referral submission is intentionally out of scope (no staff role).
 */
describe("client create vs renew role matrix", () => {
  it("admin tier may create/activate; Accounts may renew/link but not create", () => {
    assert.equal(canCreateOrActivateClients("admin"), true);
    assert.equal(canCreateOrActivateClients("operations_specialist"), true);
    assert.equal(canCreateOrActivateClients("super_admin"), true);

    assert.equal(canCreateOrActivateClients("accountant"), false);
    assert.equal(canAddClientAuthorization("accountant"), true);
    assert.equal(canLinkPriorEnrollment("accountant"), true);
  });

  it("legacy hr maps to admin tier for create/activate until reassigned", () => {
    assert.equal(canManageReferrals("hr"), true);
    assert.equal(canCreateOrActivateClients("hr"), true);
    assert.equal(canAddClientAuthorization("hr"), true);
  });

  it("renewal helpers never imply create permission", () => {
    assert.equal(canAddClientAuthorization("admin"), true);
    assert.equal(canCreateOrActivateClients("admin"), true);
    // Accounts renew path stays open without create.
    assert.equal(canAddClientAuthorization("accountant"), true);
    assert.equal(canCreateOrActivateClients("accountant"), false);
  });
});
