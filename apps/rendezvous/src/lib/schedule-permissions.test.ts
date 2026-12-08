import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canEditRendezvousStaffSchedule,
  canRemoveRendezvousSchedule,
  canViewAllRendezvousCalendars,
  canViewTeamBookingLinks,
  rendezvousScheduleNavLabel,
} from "./schedule-permissions";

describe("canEditRendezvousStaffSchedule", () => {
  it("lets Super Admin edit anyone", () => {
    assert.equal(
      canEditRendezvousStaffSchedule({
        actorRole: "super_admin",
        actorUserId: "sa",
        targetStaffUserId: "other",
      }),
      true
    );
  });

  it("lets every other role edit only their own schedule", () => {
    for (const role of [
      "admin",
      "operations_specialist",
      "accountant",
      "supervisor",
      "es",
      "transition_specialist",
      "instructor",
      "transition_director",
      "vocational_director",
    ]) {
      assert.equal(
        canEditRendezvousStaffSchedule({
          actorRole: role,
          actorUserId: "me",
          targetStaffUserId: "me",
        }),
        true,
        `${role} own`
      );
      assert.equal(
        canEditRendezvousStaffSchedule({
          actorRole: role,
          actorUserId: "me",
          targetStaffUserId: "other",
        }),
        false,
        `${role} other`
      );
    }
  });
});

describe("calendar / booking-link view scopes", () => {
  it("gives admin-tier and accountant view-all calendars", () => {
    assert.equal(canViewAllRendezvousCalendars("super_admin"), true);
    assert.equal(canViewAllRendezvousCalendars("admin"), true);
    assert.equal(canViewAllRendezvousCalendars("operations_specialist"), true);
    assert.equal(canViewAllRendezvousCalendars("accountant"), true);
    assert.equal(canViewAllRendezvousCalendars("supervisor"), false);
    assert.equal(canViewAllRendezvousCalendars("es"), false);
  });

  it("gives supervisors and directors team booking-link access", () => {
    assert.equal(canViewTeamBookingLinks("supervisor"), true);
    assert.equal(canViewTeamBookingLinks("transition_director"), true);
    assert.equal(canViewTeamBookingLinks("vocational_director"), true);
    assert.equal(canViewTeamBookingLinks("admin"), true);
    assert.equal(canViewTeamBookingLinks("es"), false);
    assert.equal(canViewTeamBookingLinks("instructor"), false);
  });

  it("restricts Remove to Super Admin", () => {
    assert.equal(canRemoveRendezvousSchedule("super_admin"), true);
    assert.equal(canRemoveRendezvousSchedule("admin"), false);
    assert.equal(canRemoveRendezvousSchedule("operations_specialist"), false);
  });
});

describe("rendezvousScheduleNavLabel", () => {
  it("keeps Admin Setup for Super Admin and renames My Schedule for everyone else", () => {
    assert.equal(rendezvousScheduleNavLabel("super_admin"), "Admin Setup");
    assert.equal(
      rendezvousScheduleNavLabel("operations_specialist"),
      "My Schedule & Booking Links"
    );
    assert.equal(rendezvousScheduleNavLabel("supervisor"), "My Schedule & Booking Links");
    assert.equal(rendezvousScheduleNavLabel("es"), "My Schedule & Booking Links");
  });
});
