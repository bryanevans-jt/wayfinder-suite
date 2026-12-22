import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTHORIZATION_AUTO_COMPLETE_GRACE_DAYS,
  PROFILE_AUTHORIZATION_SENTINEL_ID,
  authorizationEligibleForAutoComplete,
  authorizationHistoryCorrectionButtonsVisible,
  authorizationNumberCorrectionUpdate,
  authorizedHoursCorrectionUpdate,
  buildProfileAuthorizationDisplayItem,
  canManageAuthorizationCompletion,
  clientHasLaterOrFutureAuthorization,
  duplicateAuthorizationNumberWarning,
  isProfileAuthorizationSentinel,
  referralMaySetClientAuthorizationFields,
  resolveProfileAuthorizationSeedFields,
  resolveProfileAuthorizationStartDateYmd,
  roleMayCorrectAuthorizationEndDate,
  roleMayBootstrapClientAuthorization,
  roleMayCorrectAuthorizationNumber,
  roleMayCorrectAuthorizedHours,
  selectAuthorizationsForAutoComplete,
  serviceCompleteBadgeLabel,
  shouldClearAutoCompletionAfterEndDateCorrection,
  shouldSeedAuthorizationOnActivation,
  validateAuthorizationEndDateCorrection,
  validateAuthorizationNumberCorrection,
} from "./authorization-completion";
import { parseAuthorizedHours } from "./referral-authorization-fields";
import { addCalendarDaysYmd } from "./authorization-completion-dates";
import {
  contactLogSaveBlockedForRole,
  evaluateClientContactLogLock,
} from "./client-authorization-lock";

describe("AUTHORIZATION_AUTO_COMPLETE_GRACE_DAYS", () => {
  it("is the single named 14-day constant", () => {
    assert.equal(AUTHORIZATION_AUTO_COMPLETE_GRACE_DAYS, 14);
  });
});

describe("addCalendarDaysYmd", () => {
  it("adds calendar days across month boundaries", () => {
    assert.equal(addCalendarDaysYmd("2026-01-20", 14), "2026-02-03");
    assert.equal(addCalendarDaysYmd("2026-02-20", 14), "2026-03-06");
  });
});

describe("authorizationEligibleForAutoComplete / selectAuthorizationsForAutoComplete", () => {
  const base = {
    id: "a1",
    client_id: "c1",
    authorization_number: "N-1",
    service_id: "s1",
    start_date: "2026-01-01",
    end_date: "2026-01-31",
    authorized_hours: 40,
    notes: null,
    created_at: "2026-01-01T00:00:00Z",
    completed_at: null,
    completed_by: null,
    completion_source: null,
  };

  it("selects on the 14-day boundary and not before", () => {
    // end 2026-01-31 + 14 = 2026-02-14
    assert.equal(
      authorizationEligibleForAutoComplete({
        endDate: "2026-01-31",
        completedAt: null,
        todayYmd: "2026-02-13",
        hasLaterOrFutureAuthorization: false,
      }),
      false
    );
    assert.equal(
      authorizationEligibleForAutoComplete({
        endDate: "2026-01-31",
        completedAt: null,
        todayYmd: "2026-02-14",
        hasLaterOrFutureAuthorization: false,
      }),
      true
    );
  });

  it("denies when a newer authorization is present", () => {
    const newer = {
      ...base,
      id: "a2",
      start_date: "2026-02-01",
      end_date: "2026-06-30",
    };
    assert.equal(
      clientHasLaterOrFutureAuthorization({
        candidate: base,
        all: [base, newer],
        todayYmd: "2026-03-01",
      }),
      true
    );
    const selected = selectAuthorizationsForAutoComplete({
      rows: [base, newer],
      todayYmd: "2026-03-01",
    });
    assert.equal(selected.length, 0);
  });

  it("selects the ended auth when it is alone past the grace window", () => {
    const selected = selectAuthorizationsForAutoComplete({
      rows: [base],
      todayYmd: "2026-02-20",
    });
    assert.equal(selected.length, 1);
    assert.equal(selected[0]?.id, "a1");
  });

  it("skips already-complete rows", () => {
    const selected = selectAuthorizationsForAutoComplete({
      rows: [{ ...base, completed_at: "2026-02-15T12:00:00Z", completion_source: "auto" }],
      todayYmd: "2026-03-01",
    });
    assert.equal(selected.length, 0);
  });
});

describe("canManageAuthorizationCompletion", () => {
  it("allows Accounts and admin tier only", () => {
    assert.equal(canManageAuthorizationCompletion("accountant"), true);
    assert.equal(canManageAuthorizationCompletion("admin"), true);
    assert.equal(canManageAuthorizationCompletion("super_admin"), true);
    assert.equal(canManageAuthorizationCompletion("operations_specialist"), true);
    assert.equal(canManageAuthorizationCompletion("es"), false);
    assert.equal(canManageAuthorizationCompletion("supervisor"), false);
    assert.equal(canManageAuthorizationCompletion("vocational_director"), false);
  });
});

describe("roleMayCorrectAuthorizationEndDate", () => {
  it("allows admin tier typo fixes; blocks Accounts and everyone else", () => {
    assert.equal(roleMayCorrectAuthorizationEndDate("super_admin"), true);
    assert.equal(roleMayCorrectAuthorizationEndDate("admin"), true);
    assert.equal(roleMayCorrectAuthorizationEndDate("operations_specialist"), true);
    assert.equal(roleMayCorrectAuthorizationEndDate("accountant"), false);
    assert.equal(roleMayCorrectAuthorizationEndDate("es"), false);
    assert.equal(roleMayCorrectAuthorizationEndDate("supervisor"), false);
    assert.equal(roleMayCorrectAuthorizationEndDate("vocational_director"), false);
  });
});

describe("roleMayCorrectAuthorizationNumber", () => {
  it("allows super_admin and operations_specialist (not admin)", () => {
    assert.equal(roleMayCorrectAuthorizationNumber("super_admin"), true);
    assert.equal(roleMayCorrectAuthorizationNumber("admin"), false);
    assert.equal(roleMayCorrectAuthorizationNumber("operations_specialist"), true);
    assert.equal(roleMayCorrectAuthorizationNumber("accountant"), false);
    assert.equal(roleMayCorrectAuthorizationNumber("es"), false);
    assert.equal(roleMayCorrectAuthorizationNumber("supervisor"), false);
    assert.equal(roleMayCorrectAuthorizationNumber("hr"), false);
    assert.equal(roleMayCorrectAuthorizationNumber(null), false);
  });
});


describe("roleMayBootstrapClientAuthorization", () => {
  it("allows only super_admin (not admin, accounts, or field roles)", () => {
    assert.equal(roleMayBootstrapClientAuthorization("super_admin"), true);
    assert.equal(roleMayBootstrapClientAuthorization("admin"), false);
    assert.equal(roleMayBootstrapClientAuthorization("operations_specialist"), false);
    assert.equal(roleMayBootstrapClientAuthorization("accountant"), false);
    assert.equal(roleMayBootstrapClientAuthorization("es"), false);
    assert.equal(roleMayBootstrapClientAuthorization("supervisor"), false);
    assert.equal(roleMayBootstrapClientAuthorization("vocational_director"), false);
    assert.equal(roleMayBootstrapClientAuthorization(null), false);
  });
});

describe("roleMayCorrectAuthorizedHours", () => {
  it("allows only super_admin", () => {
    assert.equal(roleMayCorrectAuthorizedHours("super_admin"), true);
    assert.equal(roleMayCorrectAuthorizedHours("admin"), false);
    assert.equal(roleMayCorrectAuthorizedHours("operations_specialist"), false);
    assert.equal(roleMayCorrectAuthorizedHours("accountant"), false);
    assert.equal(roleMayCorrectAuthorizedHours("es"), false);
    assert.equal(roleMayCorrectAuthorizedHours("supervisor"), false);
    assert.equal(roleMayCorrectAuthorizedHours("vocational_director"), false);
    assert.equal(roleMayCorrectAuthorizedHours(null), false);
  });
});

describe("authorizedHoursCorrectionUpdate", () => {
  it("updates only authorized_hours and can clear to null", () => {
    assert.deepEqual(authorizedHoursCorrectionUpdate(40), { authorized_hours: 40 });
    assert.deepEqual(authorizedHoursCorrectionUpdate(0), { authorized_hours: 0 });
    assert.deepEqual(authorizedHoursCorrectionUpdate(null), { authorized_hours: null });
    assert.deepEqual(Object.keys(authorizedHoursCorrectionUpdate(12.5)), ["authorized_hours"]);
  });

  it("clears empty input to null, keeps 0, and rejects negatives or non-numeric text", () => {
    assert.deepEqual(parseAuthorizedHours(""), { ok: true, value: null });
    assert.deepEqual(parseAuthorizedHours("  "), { ok: true, value: null });
    assert.deepEqual(parseAuthorizedHours(0), { ok: true, value: 0 });
    assert.deepEqual(parseAuthorizedHours("0"), { ok: true, value: 0 });
    assert.equal(parseAuthorizedHours(-1).ok, false);
    assert.equal(parseAuthorizedHours("-3").ok, false);
    assert.equal(parseAuthorizedHours("abc").ok, false);
  });
});

describe("validateAuthorizationNumberCorrection", () => {
  it("trims whitespace and rejects empty values", () => {
    assert.deepEqual(validateAuthorizationNumberCorrection({ authorizationNumber: "  AUTH-9  " }), {
      ok: true,
      authorizationNumber: "AUTH-9",
    });
    const blank = validateAuthorizationNumberCorrection({ authorizationNumber: "   " });
    assert.equal(blank.ok, false);
    if (!blank.ok) {
      assert.match(blank.error, /required/i);
    }
    const missing = validateAuthorizationNumberCorrection({ authorizationNumber: null });
    assert.equal(missing.ok, false);
  });
});

describe("authorizationNumberCorrectionUpdate", () => {
  it("updates only the authorization_number field", () => {
    const patch = authorizationNumberCorrectionUpdate("WRT-42");
    assert.deepEqual(patch, { authorization_number: "WRT-42" });
    assert.deepEqual(Object.keys(patch), ["authorization_number"]);
  });
});

describe("duplicateAuthorizationNumberWarning", () => {
  it("warns when another authorization already uses the number (case-insensitive)", () => {
    assert.equal(
      duplicateAuthorizationNumberWarning({
        authorizationId: "a1",
        authorizationNumber: "AUTH-1",
        others: [
          { id: "a1", authorization_number: "AUTH-1" },
          { id: "a2", authorization_number: "auth-1" },
        ],
      }),
      "This authorization number is already used on another authorization."
    );
    assert.equal(
      duplicateAuthorizationNumberWarning({
        authorizationId: "a1",
        authorizationNumber: "AUTH-1",
        others: [{ id: "a2", authorization_number: "OTHER" }],
      }),
      null
    );
  });
});

describe("validateAuthorizationEndDateCorrection", () => {
  it("requires end on/after start and rejects inverted ranges", () => {
    assert.deepEqual(
      validateAuthorizationEndDateCorrection({
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      }),
      { ok: true, endDate: "2026-01-31" }
    );
    assert.equal(
      validateAuthorizationEndDateCorrection({
        startDate: "2026-01-01",
        endDate: "2026-01-01",
      }).ok,
      true
    );
    const bad = validateAuthorizationEndDateCorrection({
      startDate: "2026-02-01",
      endDate: "2026-01-15",
    });
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.match(bad.error, /on or after/i);
    }
    const missing = validateAuthorizationEndDateCorrection({
      startDate: "2026-01-01",
      endDate: null,
    });
    assert.equal(missing.ok, false);
  });

  it("rejects missing start when correcting an end date", () => {
    const missingStart = validateAuthorizationEndDateCorrection({
      startDate: null,
      endDate: "2026-01-31",
    });
    assert.equal(missingStart.ok, false);
  });
});

describe("profile authorization display + activation seed helpers", () => {
  it("builds a sentinel list item from profile fields for end-date correction", () => {
    const item = buildProfileAuthorizationDisplayItem({
      authorizationNumber: "AUTH-100",
      serviceName: "Job Coaching",
      authorizedHours: 40,
      endDate: "2026-06-30",
      createdAtYmd: "2026-01-15",
      todayYmd: "2026-03-01",
    });
    assert.ok(item);
    assert.equal(item?.id, PROFILE_AUTHORIZATION_SENTINEL_ID);
    assert.equal(isProfileAuthorizationSentinel(item?.id), true);
    assert.equal(item?.startDate, "2026-01-15");
    assert.equal(item?.endDate, "2026-06-30");
    assert.equal(item?.authorizationNumber, "AUTH-100");
    assert.equal(item?.authorizedHours, 40);

    assert.equal(
      buildProfileAuthorizationDisplayItem({
        authorizationNumber: null,
        serviceName: null,
        authorizedHours: null,
        endDate: null,
        createdAtYmd: "2026-01-15",
        todayYmd: "2026-03-01",
      }),
      null
    );
  });

  it("shows Edit authorization number and Edit authorized hours on the placeholder row", () => {
    const placeholder = authorizationHistoryCorrectionButtonsVisible({
      canCorrectAuthorizationNumber: true,
      canCorrectAuthorizedHours: true,
      canCorrectEndDate: true,
      isProfileSentinel: true,
    });
    assert.equal(placeholder.editAuthorizationNumber, true);
    assert.equal(placeholder.editAuthorizedHours, true);
    assert.equal(placeholder.editEndDate, true);
    assert.equal(placeholder.manageCompletion, false);

    const opsHoursDenied = authorizationHistoryCorrectionButtonsVisible({
      canCorrectAuthorizationNumber: true,
      canCorrectAuthorizedHours: false,
      canCorrectEndDate: true,
      isProfileSentinel: true,
    });
    assert.equal(opsHoursDenied.editAuthorizationNumber, true);
    assert.equal(opsHoursDenied.editAuthorizedHours, false);
  });

  it("applies placeholder number and hours corrections when seeding from profile", () => {
    const numberSeed = resolveProfileAuthorizationSeedFields({
      profileAuthorizationNumber: "IJP",
      profileAuthorizedHours: 40,
      profileAuthorizationEndDate: "2026-06-30",
      authorizationNumberCorrection: "AUTH-200",
    });
    assert.equal(numberSeed.previousNumber, "IJP");
    assert.equal(numberSeed.authorizationNumber, "AUTH-200");
    assert.equal(numberSeed.authorizedHours, 40);
    assert.equal(numberSeed.authorizationEndDate, "2026-06-30");

    const clearHours = resolveProfileAuthorizationSeedFields({
      profileAuthorizationNumber: "AUTH-200",
      profileAuthorizedHours: 40,
      profileAuthorizationEndDate: "2026-06-30",
      authorizedHoursCorrection: null,
    });
    assert.equal(clearHours.previousHours, 40);
    assert.equal(clearHours.authorizedHours, null);
    assert.equal(clearHours.authorizationNumber, "AUTH-200");

    const zeroHours = resolveProfileAuthorizationSeedFields({
      profileAuthorizationNumber: "AUTH-200",
      profileAuthorizedHours: 40,
      profileAuthorizationEndDate: "2026-06-30",
      authorizedHoursCorrection: 0,
    });
    assert.equal(zeroHours.authorizedHours, 0);
  });

  it("resolves start date from created_at, then referred_at, then today, then end", () => {
    assert.equal(
      resolveProfileAuthorizationStartDateYmd({
        createdAtYmd: "2026-01-10",
        referredAtYmd: "2026-01-01",
        endDateYmd: "2026-06-30",
        todayYmd: "2026-03-01",
      }),
      "2026-01-10"
    );
    assert.equal(
      resolveProfileAuthorizationStartDateYmd({
        createdAtYmd: null,
        referredAtYmd: "2026-01-01",
        endDateYmd: "2026-06-30",
        todayYmd: "2026-03-01",
      }),
      "2026-01-01"
    );
    assert.equal(
      resolveProfileAuthorizationStartDateYmd({
        createdAtYmd: null,
        referredAtYmd: null,
        endDateYmd: "2026-06-30",
        todayYmd: "2026-03-01",
      }),
      "2026-03-01"
    );
    assert.equal(
      resolveProfileAuthorizationStartDateYmd({
        createdAtYmd: null,
        referredAtYmd: null,
        endDateYmd: "2026-06-30",
        todayYmd: "",
      }),
      "2026-06-30"
    );
  });

  it("gates activation seeding on service plus at least one auth field", () => {
    assert.equal(
      shouldSeedAuthorizationOnActivation({
        serviceId: "svc-1",
        authorizationNumber: "AUTH-1",
        authorizationEndDate: null,
        authorizedHours: null,
      }),
      true
    );
    assert.equal(
      shouldSeedAuthorizationOnActivation({
        serviceId: "svc-1",
        authorizationNumber: null,
        authorizationEndDate: "2026-06-30",
        authorizedHours: null,
      }),
      true
    );
    assert.equal(
      shouldSeedAuthorizationOnActivation({
        serviceId: "svc-1",
        authorizationNumber: null,
        authorizationEndDate: null,
        authorizedHours: 20,
      }),
      true
    );
    assert.equal(
      shouldSeedAuthorizationOnActivation({
        serviceId: null,
        authorizationNumber: "AUTH-1",
        authorizationEndDate: "2026-06-30",
        authorizedHours: 20,
      }),
      false
    );
    assert.equal(
      shouldSeedAuthorizationOnActivation({
        serviceId: "svc-1",
        authorizationNumber: null,
        authorizationEndDate: null,
        authorizedHours: null,
      }),
      false
    );
  });

  it("keeps end>=start when profile start falls back to end date", () => {
    const start = resolveProfileAuthorizationStartDateYmd({
      createdAtYmd: null,
      referredAtYmd: null,
      endDateYmd: "2026-06-30",
      todayYmd: "",
    });
    assert.deepEqual(
      validateAuthorizationEndDateCorrection({
        startDate: start,
        endDate: "2026-06-30",
      }),
      { ok: true, endDate: "2026-06-30" }
    );
  });
});

describe("shouldClearAutoCompletionAfterEndDateCorrection", () => {
  it("clears auto completion when the new end date is no longer past grace", () => {
    assert.equal(
      shouldClearAutoCompletionAfterEndDateCorrection({
        completionSource: "auto",
        completedAt: "2026-02-20T00:00:00Z",
        newEndDate: "2026-03-15",
        todayYmd: "2026-03-01",
        hasLaterOrFutureAuthorization: false,
      }),
      true
    );
    assert.equal(
      shouldClearAutoCompletionAfterEndDateCorrection({
        completionSource: "auto",
        completedAt: "2026-02-20T00:00:00Z",
        newEndDate: "2026-01-10",
        todayYmd: "2026-03-01",
        hasLaterOrFutureAuthorization: false,
      }),
      false
    );
    assert.equal(
      shouldClearAutoCompletionAfterEndDateCorrection({
        completionSource: "manual",
        completedAt: "2026-02-20T00:00:00Z",
        newEndDate: "2026-03-15",
        todayYmd: "2026-03-01",
        hasLaterOrFutureAuthorization: false,
      }),
      false
    );
  });
});

describe("catch-up when service complete", () => {
  it("still allows in-period catch-up logs after auth ended (completion does not tighten pause)", () => {
    const lock = evaluateClientContactLogLock({
      authorizations: [{ startDate: "2026-01-01", endDate: "2026-01-31" }],
      serviceName: "Job Coaching",
      todayYmd: "2026-03-01",
    });
    assert.equal(lock.locked, true);
    assert.equal(
      contactLogSaveBlockedForRole({
        role: "es",
        lock,
        serviceDateYmd: "2026-01-15",
      }).blocked,
      false
    );
    assert.equal(
      contactLogSaveBlockedForRole({
        role: "es",
        lock,
        serviceDateYmd: "2026-03-01",
      }).blocked,
      true
    );
    // Badge helper is independent of the lock.
    assert.equal(serviceCompleteBadgeLabel(true), "Service complete");
    assert.equal(serviceCompleteBadgeLabel(false), null);
  });
});

describe("referralMaySetClientAuthorizationFields", () => {
  it("allows brand-new referral intake without history", () => {
    assert.equal(
      referralMaySetClientAuthorizationFields({
        intakeStatus: "new_referral",
        hasAuthorizationHistory: false,
      }),
      true
    );
    assert.equal(
      referralMaySetClientAuthorizationFields({
        intakeStatus: "pending_authorization",
        hasAuthorizationHistory: false,
      }),
      true
    );
  });

  it("blocks existing clients and any client with authorization history", () => {
    assert.equal(
      referralMaySetClientAuthorizationFields({
        intakeStatus: "active",
        hasAuthorizationHistory: false,
      }),
      false
    );
    assert.equal(
      referralMaySetClientAuthorizationFields({
        intakeStatus: "new_referral",
        hasAuthorizationHistory: true,
      }),
      false
    );
    assert.equal(
      referralMaySetClientAuthorizationFields({
        intakeStatus: "pending_authorization",
        hasAuthorizationHistory: true,
      }),
      false
    );
  });
});
