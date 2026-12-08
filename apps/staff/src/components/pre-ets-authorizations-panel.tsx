"use client";

import { PreEtsAuthorizationFinalizeModal } from "@/components/pre-ets-authorization-finalize-modal";
import { PreEtsServiceCodeDisplay } from "@/components/pre-ets-service-code-display";
import { preEtsAuthorizationEventLabel } from "@/lib/pre-ets-event-labels";
import {
  isPreEtsServiceMonthFilterOmitted,
  parsePreEtsServiceMonthFilter,
} from "@/lib/pre-ets-service-month";
import { Fragment, useCallback, useEffect, useState } from "react";

type Authorization = {
  id: string;
  auth_number: string | null;
  auth_type: string;
  service_code: string;
  service_label: string | null;
  service_month: string;
  pre_ets_schools: { name: string } | null;
  pre_ets_program_groups: {
    group_name: string;
    instructor_name: string | null;
    class_time: string | null;
  } | null;
};

type RosterRow = {
  id: string;
  participantId: string | null;
  fullName: string | null;
  unitsApproved: number | null;
};

type AuthEvent = {
  id: string;
  authorization_id: string;
  event_kind: string;
  created_at: string;
  metadata?: Record<string, unknown> | null;
  profiles: { full_name: string } | { full_name: string }[] | null;
};

type AuthTab = "all" | "group" | "individual" | "pending";

function schoolName(auth: Authorization): string {
  return auth.pre_ets_schools?.name ?? "—";
}

function actorName(profiles: AuthEvent["profiles"]): string {
  if (!profiles) return "System";
  if (Array.isArray(profiles)) return profiles[0]?.full_name ?? "Unknown";
  return profiles.full_name ?? "Unknown";
}

export function PreEtsAuthorizationsPanel() {
  const [authorizations, setAuthorizations] = useState<Authorization[]>([]);
  /** Display value for the month control (may be incomplete while typing in Firefox). */
  const [monthInput, setMonthInput] = useState("");
  /** Only valid YYYY-MM (or empty) — drives fetches. Never set to free-text fragments. */
  const [monthFilter, setMonthFilter] = useState("");
  const [monthError, setMonthError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<AuthTab>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [canFinalize, setCanFinalize] = useState(false);
  const [canViewChangeLog, setCanViewChangeLog] = useState(false);
  const [canEditRosterAfterAuthorization, setCanEditRosterAfterAuthorization] = useState(false);
  const [canEditAuthorizationNumber, setCanEditAuthorizationNumber] = useState(false);
  const [canEditServiceCode, setCanEditServiceCode] = useState(false);
  const [finalizeTarget, setFinalizeTarget] = useState<Authorization | null>(null);
  const [editTarget, setEditTarget] = useState<Authorization | null>(null);
  const [changeLogAuthId, setChangeLogAuthId] = useState<string | null>(null);
  const [changeLogEvents, setChangeLogEvents] = useState<AuthEvent[]>([]);
  const [recentEvents, setRecentEvents] = useState<AuthEvent[]>([]);
  const [showRecentChangeLog, setShowRecentChangeLog] = useState(false);

  const [pendingAuthorizationId, setPendingAuthorizationId] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authType = params.get("authType");
    const monthParam = params.get("month");
    const authorizationId = params.get("authorizationId");
    if (authType === "pending" || authType === "group" || authType === "individual") {
      setTab(authType);
    }
    if (monthParam && !isPreEtsServiceMonthFilterOmitted(monthParam)) {
      const parsed = parsePreEtsServiceMonthFilter(monthParam);
      if (parsed.ok) {
        setMonthInput(parsed.inputMonth);
        setMonthFilter(parsed.inputMonth);
        setMonthError(null);
      } else {
        setMonthInput(monthParam);
        setMonthFilter("");
        setMonthError(parsed.error);
      }
    }
    if (authorizationId) {
      setPendingAuthorizationId(authorizationId);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/pre-ets/access");
      const data = (await res.json()) as {
        access?: {
          canAccounts?: boolean;
          canFinalizeAuthorizations?: boolean;
          canEditRosterAfterAuthorization?: boolean;
          canEditAuthorizationNumber?: boolean;
          canEditAuthorizationServiceCode?: boolean;
        };
      };
      if (res.ok) {
        setCanFinalize(data.access?.canFinalizeAuthorizations ?? false);
        setCanViewChangeLog(Boolean(data.access?.canAccounts));
        setCanEditRosterAfterAuthorization(
          data.access?.canEditRosterAfterAuthorization ?? false
        );
        setCanEditAuthorizationNumber(data.access?.canEditAuthorizationNumber ?? false);
        setCanEditServiceCode(data.access?.canEditAuthorizationServiceCode ?? false);
      }
    })();
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (monthFilter) params.set("month", monthFilter);
    if (tab !== "all") params.set("authType", tab);
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await fetch(`/api/pre-ets/authorizations${qs}`);
    const data = (await res.json()) as { authorizations?: Authorization[]; error?: string };
    if (res.ok) {
      setAuthorizations(data.authorizations ?? []);
      setLoadError(null);
      return;
    }
    setLoadError(data.error ?? "Could not load authorizations.");
  }, [monthFilter, tab]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!pendingAuthorizationId || authorizations.length === 0) return;
    const match = authorizations.find((a) => a.id === pendingAuthorizationId);
    if (!match) return;
    setPendingAuthorizationId(null);
    void (async () => {
      setExpandedId(match.id);
      const res = await fetch(`/api/pre-ets/authorizations/${match.id}/roster`);
      const data = (await res.json()) as { roster?: RosterRow[] };
      if (res.ok) setRoster(data.roster ?? []);
    })();
  }, [pendingAuthorizationId, authorizations]);

  function onMonthInputChange(value: string) {
    setMonthInput(value);
    if (isPreEtsServiceMonthFilterOmitted(value)) {
      setMonthFilter("");
      setMonthError(null);
      return;
    }
    const parsed = parsePreEtsServiceMonthFilter(value);
    if (parsed.ok) {
      setMonthFilter(parsed.inputMonth);
      setMonthError(null);
      return;
    }
    // Incomplete / invalid typing: keep last applied filter; do not fetch with garbage.
    setMonthError(parsed.error);
  }

  async function toggleRoster(authId: string) {
    if (expandedId === authId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(authId);
    const res = await fetch(`/api/pre-ets/authorizations/${authId}/roster`);
    const data = (await res.json()) as { roster?: RosterRow[] };
    if (res.ok) setRoster(data.roster ?? []);
  }

  async function toggleChangeLog(authId: string) {
    if (changeLogAuthId === authId) {
      setChangeLogAuthId(null);
      setChangeLogEvents([]);
      return;
    }
    setChangeLogAuthId(authId);
    const res = await fetch(
      `/api/pre-ets/authorization-events?authorizationId=${encodeURIComponent(authId)}&limit=30`
    );
    const data = (await res.json()) as { events?: AuthEvent[] };
    if (res.ok) setChangeLogEvents(data.events ?? []);
  }

  async function toggleRecentChangeLog() {
    if (showRecentChangeLog) {
      setShowRecentChangeLog(false);
      return;
    }
    setShowRecentChangeLog(true);
    const res = await fetch("/api/pre-ets/authorization-events?limit=40");
    const data = (await res.json()) as { events?: AuthEvent[] };
    if (res.ok) setRecentEvents(data.events ?? []);
  }

  const tabs: { id: AuthTab; label: string }[] = [
    { id: "all", label: "All" },
    { id: "group", label: "Group" },
    { id: "individual", label: "Individual" },
    { id: "pending", label: "Pending" },
  ];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-brand-black">Authorizations &amp; rosters</h2>
          <p className="mt-1 text-sm text-brand-black/65">
            Pending rosters appear after Admin, Accounts Specialist, or Super Admin uploads the
            Pre-ETS spreadsheet. Instructors receive next-month rosters on the 20th even before
            GVRA authorization numbers exist; add A&amp;I numbers here when they arrive.
          </p>
        </div>
        <label className="text-sm">
          <span className="font-medium">Filter month</span>
          <input
            type="month"
            pattern="[0-9]{4}-[0-9]{2}"
            placeholder="YYYY-MM"
            title="Enter a month as YYYY-MM"
            className="mt-1 block rounded-lg border border-neutral-300 px-3 py-2"
            value={monthInput}
            onChange={(e) => onMonthInputChange(e.target.value)}
          />
          {monthError ? (
            <span className="mt-1 block text-xs text-red-700">{monthError}</span>
          ) : null}
        </label>
      </div>

      {loadError ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {loadError}
        </p>
      ) : null}

      <nav className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === t.id
                ? "bg-brand-green/10 text-brand-green"
                : "text-brand-black/70 hover:bg-neutral-100"
            }`}
          >
            {t.label}
          </button>
        ))}
        {canViewChangeLog ? (
          <button
            type="button"
            onClick={() => void toggleRecentChangeLog()}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              showRecentChangeLog
                ? "bg-brand-green/10 text-brand-green"
                : "text-brand-black/70 hover:bg-neutral-100"
            }`}
          >
            Change log
          </button>
        ) : null}
      </nav>

      {canViewChangeLog && showRecentChangeLog ? (
        <div className="rounded-xl border border-neutral-200 bg-neutral-50/80 p-4">
          <h3 className="text-sm font-semibold text-brand-black">Recent authorization changes</h3>
          <p className="mt-1 text-xs text-brand-black/60">
            Read-only audit of authorization number and roster student edits.
          </p>
          <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto text-xs text-brand-black/75">
            {recentEvents.length === 0 ? (
              <li>No authorization changes recorded yet.</li>
            ) : (
              recentEvents.map((e) => (
                <li key={e.id}>
                  {new Date(e.created_at).toLocaleString()} ·{" "}
                  {preEtsAuthorizationEventLabel(e.event_kind)} · {actorName(e.profiles)}
                </li>
              ))
            )}
          </ul>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-neutral-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-neutral-50 text-brand-black/70">
            <tr>
              <th className="px-3 py-2">Auth #</th>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2">School / Group</th>
              <th className="px-3 py-2">Service code</th>
              <th className="px-3 py-2">Month</th>
              <th className="px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {authorizations.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-brand-black/55">
                  No authorizations in this view. Commit a district worksheet import first.
                </td>
              </tr>
            ) : (
              authorizations.map((a) => (
                <Fragment key={a.id}>
                  <tr className="border-t border-neutral-100">
                    <td className="px-3 py-2 font-mono text-xs">{a.auth_number ?? "pending"}</td>
                    <td className="px-3 py-2 capitalize">{a.auth_type}</td>
                    <td className="px-3 py-2">
                      {schoolName(a)}
                      {a.pre_ets_program_groups?.group_name
                        ? ` · ${a.pre_ets_program_groups.group_name}`
                        : ""}
                    </td>
                    <td className="px-3 py-2">
                      <PreEtsServiceCodeDisplay code={a.service_code} label={a.service_label} />
                    </td>
                    <td className="px-3 py-2">{a.service_month?.slice(0, 7)}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="text-xs text-brand-green hover:underline"
                          onClick={() => void toggleRoster(a.id)}
                        >
                          {expandedId === a.id ? "Hide roster" : "View roster"}
                        </button>
                        {canFinalize && a.auth_type === "pending" && !a.auth_number ? (
                          <button
                            type="button"
                            className="text-xs font-semibold text-brand-gold hover:underline"
                            onClick={() => setFinalizeTarget(a)}
                          >
                            Enter authorization
                          </button>
                        ) : null}
                        {(canFinalize && a.auth_type === "pending" && !a.auth_number) ||
                        (canEditRosterAfterAuthorization && a.auth_number) ? (
                          <button
                            type="button"
                            className="text-xs text-brand-green hover:underline"
                            onClick={() => setEditTarget(a)}
                          >
                            Edit roster
                          </button>
                        ) : null}
                        {a.auth_number ? (
                          <a
                            href={`/api/pre-ets/authorizations/${a.id}/roster-pdf`}
                            className="text-xs text-brand-green hover:underline"
                            target="_blank"
                            rel="noreferrer"
                          >
                            Print PDF
                          </a>
                        ) : null}
                        {canViewChangeLog ? (
                          <button
                            type="button"
                            className="text-xs text-brand-black/60 hover:underline"
                            onClick={() => void toggleChangeLog(a.id)}
                          >
                            {changeLogAuthId === a.id ? "Hide change log" : "Change log"}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  {expandedId === a.id ? (
                    <tr className="border-t border-neutral-50 bg-neutral-50/50">
                      <td colSpan={6} className="px-3 py-3">
                        <p className="mb-2 text-xs text-brand-black/80">
                          <span className="font-semibold">Service code for this roster: </span>
                          <PreEtsServiceCodeDisplay
                            code={a.service_code}
                            label={a.service_label}
                            prominent
                          />
                        </p>
                        <ul className="space-y-1 text-xs text-brand-black/75">
                          {roster.length === 0 ? (
                            <li>No roster students on file.</li>
                          ) : (
                            roster.map((row) => (
                              <li key={row.id}>
                                {row.fullName} · PID {row.participantId ?? "—"} ·{" "}
                                {row.unitsApproved ?? 0} units approved
                              </li>
                            ))
                          )}
                        </ul>
                      </td>
                    </tr>
                  ) : null}
                  {changeLogAuthId === a.id ? (
                    <tr className="border-t border-neutral-50 bg-neutral-50/50">
                      <td colSpan={6} className="px-3 py-3">
                        <p className="mb-2 text-xs font-semibold text-brand-black">Change log</p>
                        <ul className="space-y-1 text-xs text-brand-black/75">
                          {changeLogEvents.length === 0 ? (
                            <li>No changes recorded for this authorization.</li>
                          ) : (
                            changeLogEvents.map((e) => (
                              <li key={e.id}>
                                {new Date(e.created_at).toLocaleString()} ·{" "}
                                {preEtsAuthorizationEventLabel(e.event_kind)} ·{" "}
                                {actorName(e.profiles)}
                              </li>
                            ))
                          )}
                        </ul>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>

      {finalizeTarget ? (
        <PreEtsAuthorizationFinalizeModal
          authorizationId={finalizeTarget.id}
          schoolLabel={`${schoolName(finalizeTarget)}${
            finalizeTarget.pre_ets_program_groups?.group_name
              ? ` · ${finalizeTarget.pre_ets_program_groups.group_name}`
              : ""
          }`}
          canEditServiceCode={canEditServiceCode}
          onClose={() => setFinalizeTarget(null)}
          onSaved={() => void load()}
        />
      ) : null}

      {editTarget ? (
        <PreEtsAuthorizationFinalizeModal
          mode="edit"
          authorizationId={editTarget.id}
          schoolLabel={`${schoolName(editTarget)}${
            editTarget.pre_ets_program_groups?.group_name
              ? ` · ${editTarget.pre_ets_program_groups.group_name}`
              : ""
          }`}
          canEditServiceCode={canEditServiceCode}
          canEditAuthorizationNumber={canEditAuthorizationNumber}
          onClose={() => setEditTarget(null)}
          onSaved={() => void load()}
        />
      ) : null}
    </section>
  );
}
