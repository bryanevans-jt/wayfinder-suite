import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canActivateEndedAuthorization,
  canHideEndedAuthorization,
  canManageEndedAuthorizationMeta,
  canViewEndedAuthorizationsPage,
  clientHasNewerActiveAuthorization,
  endedAuthorizationBilledHoursWindow,
  endedAuthorizationsIncludeHiddenAllowed,
  filterEndedAuthorizationCandidates,
  isEndedAuthorization,
  isEndedAuthorizationHideActive,
  isExpiringSoonAuthorization,
  pickMostRecentAuthorizationPerClient,
  type EndedAuthorizationCandidate,
} from "./ended-authorizations";
import {
  ENDED_AUTHORIZATIONS_STAFF_PROFILE_SELECT,
  staffNameFromProfileRow,
} from "./ended-authorizations-data";

describe("ended authorization date filters", () => {
  it("ignores blank end_date for ended and expiring", () => {
    assert.equal(isEndedAuthorization(null, "2026-12-11"), false);
    assert.equal(isEndedAuthorization("", "2026-12-11"), false);
    assert.equal(isExpiringSoonAuthorization(null, "2026-12-11"), false);
  });

  it("marks ended when end_date is before today ET", () => {
    assert.equal(isEndedAuthorization("2026-12-10", "2026-12-11"), true);
    assert.equal(isEndedAuthorization("2026-12-11", "2026-12-11"), false);
  });

  it("marks expiring soon within 10-day inclusive window", () => {
    assert.equal(isExpiringSoonAuthorization("2026-12-11", "2026-12-11"), true);
    assert.equal(isExpiringSoonAuthorization("2026-12-21", "2026-12-11"), true);
    assert.equal(isExpiringSoonAuthorization("2026-12-22", "2026-12-11"), false);
    assert.equal(isExpiringSoonAuthorization("2026-12-10", "2026-12-11"), false);
  });
});

describe("newer active authorization exclusion", () => {
  const ended: EndedAuthorizationCandidate = {
    id: "auth-old",
    clientId: "c1",
    startDate: "2026-01-01",
    endDate: "2026-11-30",
    createdAt: "2026-01-01T00:00:00Z",
  };

  it("excludes when a newer active auth exists on another service", () => {
    const newerOtherService: EndedAuthorizationCandidate = {
      id: "auth-new",
      clientId: "c1",
      startDate: "2026-12-01",
      endDate: null,
      createdAt: "2026-12-01T00:00:00Z",
      serviceId: "svc-b",
    };
    assert.equal(
      clientHasNewerActiveAuthorization(ended, [ended, newerOtherService], "2026-12-11"),
      true
    );
  });

  it("does not exclude when the only other auth is older or also ended", () => {
    const olderEnded: EndedAuthorizationCandidate = {
      id: "auth-older",
      clientId: "c1",
      startDate: "2025-01-01",
      endDate: "2025-06-01",
      createdAt: "2025-01-01T00:00:00Z",
    };
    assert.equal(
      clientHasNewerActiveAuthorization(ended, [ended, olderEnded], "2026-12-11"),
      false
    );
  });
});

describe("most recent per client", () => {
  it("keeps latest end_date then start_date / created_at", () => {
    const rows: EndedAuthorizationCandidate[] = [
      {
        id: "a",
        clientId: "c1",
        startDate: "2026-01-01",
        endDate: "2026-11-15",
        createdAt: "2026-01-02T00:00:00Z",
      },
      {
        id: "b",
        clientId: "c1",
        startDate: "2026-02-01",
        endDate: "2026-11-20",
        createdAt: "2026-02-01T00:00:00Z",
      },
      {
        id: "c",
        clientId: "c2",
        startDate: "2026-03-01",
        endDate: "2026-10-01",
        createdAt: "2026-03-01T00:00:00Z",
      },
    ];
    const picked = pickMostRecentAuthorizationPerClient(rows);
    assert.deepEqual(
      picked.map((r) => r.id).sort(),
      ["b", "c"]
    );
  });
});

describe("filterEndedAuthorizationCandidates", () => {
  it("builds ended list excluding blank ends, archived handled upstream, and newer actives", () => {
    const today = "2026-12-11";
    const all: EndedAuthorizationCandidate[] = [
      {
        id: "open",
        clientId: "c-open",
        startDate: "2026-01-01",
        endDate: null,
      },
      {
        id: "ended-only",
        clientId: "c-ended",
        startDate: "2026-01-01",
        endDate: "2026-11-30",
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "ended-with-newer",
        clientId: "c-renewed",
        startDate: "2026-01-01",
        endDate: "2026-11-01",
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "active-renewal",
        clientId: "c-renewed",
        startDate: "2026-12-01",
        endDate: "2027-06-01",
        createdAt: "2026-12-01T00:00:00Z",
      },
      {
        id: "expiring",
        clientId: "c-exp",
        startDate: "2026-06-01",
        endDate: "2026-12-15",
        createdAt: "2026-06-01T00:00:00Z",
      },
    ];

    const ended = filterEndedAuthorizationCandidates(all, { tab: "ended", todayYmd: today });
    assert.deepEqual(
      ended.map((r) => r.id),
      ["ended-only"]
    );

    const expiring = filterEndedAuthorizationCandidates(all, {
      tab: "expiring",
      todayYmd: today,
    });
    assert.deepEqual(
      expiring.map((r) => r.id),
      ["expiring"]
    );
  });
});

describe("auto-unhide when newer auth ends", () => {
  it("hide stays active only for the exact hidden authorization id", () => {
    assert.equal(
      isEndedAuthorizationHideActive({
        hiddenAuthorizationId: "auth-1",
        currentAuthorizationId: "auth-1",
      }),
      true
    );
    assert.equal(
      isEndedAuthorizationHideActive({
        hiddenAuthorizationId: "auth-1",
        currentAuthorizationId: "auth-2",
      }),
      false
    );
  });
});

describe("November billed hours window", () => {
  it("uses November-only window for auths ending in Nov 2026", () => {
    assert.deepEqual(
      endedAuthorizationBilledHoursWindow({
        authorizationStartYmd: "2026-01-01",
        authorizationEndYmd: "2026-11-20",
      }),
      { startYmd: "2026-11-01", endYmd: "2026-11-30" }
    );
  });

  it("uses Dec 1+ floor for endings on/after 2026-12-01", () => {
    assert.deepEqual(
      endedAuthorizationBilledHoursWindow({
        authorizationStartYmd: "2026-10-01",
        authorizationEndYmd: "2026-12-15",
      }),
      { startYmd: "2026-12-01", endYmd: "2026-12-15" }
    );
  });

  it("returns null window for pre-November endings", () => {
    assert.equal(
      endedAuthorizationBilledHoursWindow({
        authorizationStartYmd: "2026-01-01",
        authorizationEndYmd: "2026-10-31",
      }),
      null
    );
  });
});

describe("role gates", () => {
  it("allows view for accounts and vocational director only among directors; activate excludes directors; meta is admin-tier ops", () => {
    assert.equal(canViewEndedAuthorizationsPage("accountant"), true);
    assert.equal(canViewEndedAuthorizationsPage("vocational_director"), true);
    assert.equal(canViewEndedAuthorizationsPage("transition_director"), false);
    assert.equal(canViewEndedAuthorizationsPage("es"), false);

    assert.equal(canActivateEndedAuthorization("accountant"), true);
    assert.equal(canActivateEndedAuthorization("operations_specialist"), true);
    assert.equal(canActivateEndedAuthorization("vocational_director"), false);
    assert.equal(canActivateEndedAuthorization("transition_director"), false);

    assert.equal(canManageEndedAuthorizationMeta("super_admin"), true);
    assert.equal(canManageEndedAuthorizationMeta("admin"), true);
    assert.equal(canManageEndedAuthorizationMeta("operations_specialist"), true);
    assert.equal(canManageEndedAuthorizationMeta("accountant"), false);
    assert.equal(canManageEndedAuthorizationMeta("vocational_director"), false);
    assert.equal(canManageEndedAuthorizationMeta("transition_director"), false);

    assert.equal(canHideEndedAuthorization("super_admin"), true);
    assert.equal(canHideEndedAuthorization("admin"), true);
    assert.equal(canHideEndedAuthorization("operations_specialist"), true);
    assert.equal(canHideEndedAuthorization("vocational_director"), true);
    assert.equal(canHideEndedAuthorization("accountant"), false);
    assert.equal(canHideEndedAuthorization("transition_director"), false);
    assert.equal(canHideEndedAuthorization("es"), false);
  });

  it("honors includeHidden for hide managers including vocational director", () => {
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("admin", "1"), true);
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("operations_specialist", "1"), true);
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("super_admin", "1"), true);
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("vocational_director", "1"), true);
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("accountant", "1"), false);
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("transition_director", "1"), false);
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("admin", "0"), false);
    assert.equal(endedAuthorizationsIncludeHiddenAllowed("admin", null), false);
  });
});

describe("ended authorizations staff profile select", () => {
  it("selects only id and full_name (profiles has no email)", () => {
    assert.equal(ENDED_AUTHORIZATIONS_STAFF_PROFILE_SELECT, "id, full_name");
    assert.equal(/\bemail\b/i.test(ENDED_AUTHORIZATIONS_STAFF_PROFILE_SELECT), false);
  });

  it("maps full_name with Staff fallback (no email)", () => {
    assert.equal(staffNameFromProfileRow({ full_name: "  Jordan Lee  " }), "Jordan Lee");
    assert.equal(staffNameFromProfileRow({ full_name: null }), "Staff");
    assert.equal(staffNameFromProfileRow({ full_name: "   " }, "Specialist"), "Specialist");
  });
});
