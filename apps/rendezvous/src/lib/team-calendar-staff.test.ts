import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTeamCalendarStaffDirectory,
  hiddenIdsForCheckAll,
  hiddenIdsForUncheckAll,
  resolveTeamCalendarPeoplePickerIds,
  shouldShowTeamCalendarBulkCheckControls,
} from "./team-calendar-staff";
import { resolveTeamCalendarVisibilityMode } from "./team-calendar-visibility";

describe("buildTeamCalendarStaffDirectory", () => {
  it("lists every allow-listed staff member even when only the viewer has bookings", () => {
    // Mirrors production: one confirmed booking (super_admin), many ES/TS schedules.
    const staff = buildTeamCalendarStaffDirectory({
      visibleStaffUserIds: ["bryan", "es-1", "ts-1", "sup-1"],
      schedules: [
        { staff_user_id: "bryan", display_name: "Bryan Evans" },
        { staff_user_id: "es-1", display_name: "Kayla Miley" },
        { staff_user_id: "ts-1", display_name: "Aaliyah Danielly" },
        { staff_user_id: "sup-1", display_name: "Ashley Kelley" },
      ],
      bookingStaffNames: { bryan: "Bryan Evans" },
    });
    assert.deepEqual(
      staff.map((s) => s.id).sort(),
      ["bryan", "es-1", "sup-1", "ts-1"].sort()
    );
    assert.equal(staff.find((s) => s.id === "es-1")?.name, "Kayla Miley");
  });

  it("includes allow-listed staff without a schedule row", () => {
    const staff = buildTeamCalendarStaffDirectory({
      visibleStaffUserIds: ["es-1", "es-2"],
      schedules: [{ staff_user_id: "es-1", display_name: "Kayla" }],
      profileNames: { "es-2": "Pat" },
    });
    assert.deepEqual(
      staff.map((s) => ({ id: s.id, name: s.name })),
      [
        { id: "es-1", name: "Kayla" },
        { id: "es-2", name: "Pat" },
      ]
    );
  });

  it("never includes staff outside the visibility allow-list", () => {
    const staff = buildTeamCalendarStaffDirectory({
      visibleStaffUserIds: ["es-1"],
      schedules: [
        { staff_user_id: "es-1", display_name: "Kayla" },
        { staff_user_id: "other", display_name: "Other" },
      ],
      bookingStaffNames: { other: "Other" },
    });
    assert.deepEqual(staff, [{ id: "es-1", name: "Kayla" }]);
  });

  it("falls back to profile names when schedule display_name is blank", () => {
    const staff = buildTeamCalendarStaffDirectory({
      visibleStaffUserIds: ["es-1"],
      schedules: [{ staff_user_id: "es-1", display_name: "  " }],
      profileNames: { "es-1": "Kayla Miley" },
    });
    assert.deepEqual(staff, [{ id: "es-1", name: "Kayla Miley" }]);
  });
});

describe("resolveTeamCalendarPeoplePickerIds", () => {
  it("prefers the staff directory over booking-only ids", () => {
    assert.deepEqual(
      resolveTeamCalendarPeoplePickerIds({
        staff: [
          { id: "es-1", name: "Kayla" },
          { id: "ts-1", name: "Aaliyah" },
        ],
        bookingStaffUserIds: ["bryan"],
      }),
      ["es-1", "ts-1"]
    );
  });

  it("falls back to booking ids when staff directory is empty", () => {
    assert.deepEqual(
      resolveTeamCalendarPeoplePickerIds({
        staff: [],
        bookingStaffUserIds: ["bryan", "bryan"],
      }),
      ["bryan"]
    );
  });
});

describe("super_admin calendar visibility recognition", () => {
  it("treats super_admin as admin_team (same as admin)", () => {
    assert.equal(resolveTeamCalendarVisibilityMode("super_admin"), "admin_team");
    assert.equal(resolveTeamCalendarVisibilityMode("admin"), "admin_team");
  });
});

describe("team calendar bulk check controls", () => {
  it("shows Uncheck all / Check all only when more than one calendar is visible", () => {
    assert.equal(shouldShowTeamCalendarBulkCheckControls(0), false);
    assert.equal(shouldShowTeamCalendarBulkCheckControls(1), false);
    assert.equal(shouldShowTeamCalendarBulkCheckControls(2), true);
  });

  it("Uncheck all hides every person id", () => {
    const hidden = hiddenIdsForUncheckAll(["es-1", "ts-1", ""]);
    assert.equal(hidden.has("es-1"), true);
    assert.equal(hidden.has("ts-1"), true);
    assert.equal(hidden.size, 2);
  });

  it("Check all clears the hidden set", () => {
    assert.equal(hiddenIdsForCheckAll().size, 0);
  });
});
