"use client";

import { formatAuthorizationHoursAmount } from "@wayfinder/supabase/authorization-billed-hours";
import type { EndedAuthorizationRow } from "@wayfinder/supabase/ended-authorizations-data";
import {
  formatExactHoursFromMinutes,
  type EndedAuthorizationTab,
} from "@wayfinder/supabase/ended-authorizations";
import { useCallback, useEffect, useMemo, useState } from "react";

type ServiceOption = { id: string; name: string };

type Props = {
  canActivate: boolean;
  /** Hide/unhide + Show hidden (managers + vocational director). */
  canHide: boolean;
  /** Mark requested / Clear only (managers). */
  canManageMeta: boolean;
  serviceOptions: ServiceOption[];
};

type SortKey = "specialist" | "office" | "counselor" | "endDate" | "client";

function hoursRemainingLabel(row: EndedAuthorizationRow): string {
  if (row.remainingHours == null) return "—";
  if (row.remainingHours >= 0) {
    return `${formatAuthorizationHoursAmount(row.remainingHours)} left`;
  }
  return `${formatAuthorizationHoursAmount(Math.abs(row.remainingHours))} over`;
}

export function EndedAuthorizationsWorkspace({
  canActivate,
  canHide,
  canManageMeta,
  serviceOptions,
}: Props) {
  const [tab, setTab] = useState<EndedAuthorizationTab>("ended");
  const [rows, setRows] = useState<EndedAuthorizationRow[]>([]);
  const [todayYmd, setTodayYmd] = useState("");
  const [tablesAvailable, setTablesAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [search, setSearch] = useState("");
  const [filterSpecialist, setFilterSpecialist] = useState("");
  const [filterOffice, setFilterOffice] = useState("");
  const [filterCounselor, setFilterCounselor] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("endDate");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [activateRow, setActivateRow] = useState<EndedAuthorizationRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ tab });
    if (includeHidden && canHide) params.set("includeHidden", "1");
    const res = await fetch(`/api/ended-authorizations?${params.toString()}`);
    const data = (await res.json()) as {
      rows?: EndedAuthorizationRow[];
      todayYmd?: string;
      tablesAvailable?: boolean;
      error?: string;
    };
    if (!res.ok) {
      setError(data.error ?? "Could not load authorizations");
      setRows([]);
    } else {
      setRows(data.rows ?? []);
      setTodayYmd(data.todayYmd ?? "");
      setTablesAvailable(data.tablesAvailable !== false);
    }
    setLoading(false);
  }, [tab, includeHidden, canHide]);

  useEffect(() => {
    void load();
  }, [load]);

  const specialists = useMemo(
    () =>
      [...new Set(rows.map((r) => r.specialistName).filter(Boolean) as string[])].sort((a, b) =>
        a.localeCompare(b)
      ),
    [rows]
  );
  const offices = useMemo(
    () =>
      [...new Set(rows.map((r) => r.officeName).filter(Boolean) as string[])].sort((a, b) =>
        a.localeCompare(b)
      ),
    [rows]
  );
  const counselors = useMemo(
    () =>
      [...new Set(rows.map((r) => r.counselorName).filter(Boolean) as string[])].sort((a, b) =>
        a.localeCompare(b)
      ),
    [rows]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (filterSpecialist && (r.specialistName ?? "") !== filterSpecialist) return false;
      if (filterOffice && (r.officeName ?? "") !== filterOffice) return false;
      if (filterCounselor && (r.counselorName ?? "") !== filterCounselor) return false;
      if (!q) return true;
      const hay = `${r.clientName} ${r.authorizationNumber ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
    list.sort((a, b) => {
      if (sortKey === "specialist") {
        return (a.specialistName ?? "").localeCompare(b.specialistName ?? "");
      }
      if (sortKey === "office") {
        return (a.officeName ?? "").localeCompare(b.officeName ?? "");
      }
      if (sortKey === "counselor") {
        return (a.counselorName ?? "").localeCompare(b.counselorName ?? "");
      }
      if (sortKey === "client") {
        return a.clientName.localeCompare(b.clientName);
      }
      return b.endDate.localeCompare(a.endDate);
    });
    return list;
  }, [rows, search, filterSpecialist, filterOffice, filterCounselor, sortKey]);

  async function postMeta(
    action: "hide" | "unhide" | "renewal_request" | "renewal_clear",
    row: EndedAuthorizationRow
  ) {
    setBusyKey(`${action}-${row.authorizationId}`);
    setError(null);
    try {
      const res = await fetch("/api/ended-authorizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          clientId: row.clientId,
          authorizationId: row.authorizationId,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Update failed");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyKey(null);
    }
  }

  function pdfHref(groupBy: "all" | "specialist" | "office" | "counselor") {
    const params = new URLSearchParams({ tab, groupBy });
    if (includeHidden && canHide) params.set("includeHidden", "1");
    return `/api/exports/ended-authorizations/pdf?${params.toString()}`;
  }

  return (
    <div className="mt-6 space-y-4">
      <div className="flex gap-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setTab("ended")}
          className={
            tab === "ended"
              ? "border-b-2 border-brand-green px-3 py-2 text-sm font-semibold text-brand-green"
              : "px-3 py-2 text-sm font-medium text-brand-black/60 hover:text-brand-black"
          }
        >
          Ended
        </button>
        <button
          type="button"
          onClick={() => setTab("expiring")}
          className={
            tab === "expiring"
              ? "border-b-2 border-brand-green px-3 py-2 text-sm font-semibold text-brand-green"
              : "px-3 py-2 text-sm font-medium text-brand-black/60 hover:text-brand-black"
          }
        >
          Expiring soon (10 days)
        </button>
      </div>

      {!tablesAvailable ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          Hide and renewal-requested tracking tables are not applied yet. List and PDF still work;
          apply{" "}
          <code className="text-xs">
            supabase/migrations/20261211120000_ended_authorization_tracking.sql
          </code>{" "}
          to enable shared hides and renewal flags.
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-brand-black/70">Search</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Client or auth #"
            className="rounded-md border border-neutral-300 px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-brand-black/70">Specialist</span>
          <select
            value={filterSpecialist}
            onChange={(e) => setFilterSpecialist(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2"
          >
            <option value="">All</option>
            {specialists.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-brand-black/70">GVRA Office</span>
          <select
            value={filterOffice}
            onChange={(e) => setFilterOffice(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2"
          >
            <option value="">All</option>
            {offices.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-brand-black/70">Counselor</span>
          <select
            value={filterCounselor}
            onChange={(e) => setFilterCounselor(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2"
          >
            <option value="">All</option>
            {counselors.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-brand-black/70">Sort</span>
          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="rounded-md border border-neutral-300 px-3 py-2"
          >
            <option value="endDate">End date</option>
            <option value="specialist">Specialist</option>
            <option value="office">GVRA Office</option>
            <option value="counselor">Counselor</option>
            <option value="client">Client</option>
          </select>
        </label>
        {canHide ? (
          <label className="flex items-center gap-2 text-sm text-brand-black/80">
            <input
              type="checkbox"
              checked={includeHidden}
              onChange={(e) => setIncludeHidden(e.target.checked)}
            />
            Show hidden
          </label>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2 text-sm">
        <span className="self-center text-brand-black/60">Export PDF:</span>
        {(
          [
            ["all", "All"],
            ["specialist", "By Specialist"],
            ["office", "By Office"],
            ["counselor", "By Counselor"],
          ] as const
        ).map(([key, label]) => (
          <a
            key={key}
            href={pdfHref(key)}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 font-medium text-brand-black hover:bg-neutral-50"
          >
            {label}
          </a>
        ))}
      </div>

      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      {loading ? (
        <p className="text-sm text-brand-black/60">Loading…</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-brand-black/60">
          No {tab === "ended" ? "ended" : "expiring"} authorizations
          {todayYmd ? ` as of ${todayYmd}` : ""}.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-neutral-50 text-brand-black/70">
              <tr>
                <th className="px-3 py-2">Client</th>
                <th className="px-3 py-2">Service</th>
                <th className="px-3 py-2">Auth #</th>
                <th className="px-3 py-2">Dates</th>
                <th className="px-3 py-2">Approved</th>
                <th className="px-3 py-2">Billed</th>
                <th className="px-3 py-2">Remaining</th>
                <th className="px-3 py-2">Total Hours Served</th>
                <th className="px-3 py-2">Specialist</th>
                <th className="px-3 py-2">GVRA Office</th>
                <th className="px-3 py-2">Counselor</th>
                <th className="px-3 py-2">Renewal</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr
                  key={row.authorizationId}
                  className={`border-t border-neutral-100 ${
                    row.hidden ? "bg-neutral-50 text-brand-black/70" : ""
                  }`}
                >
                  <td className="px-3 py-2 font-medium">
                    <a
                      href={`/dashboard/clients/${row.clientId}`}
                      className="text-brand-green hover:underline"
                    >
                      {row.clientName}
                    </a>
                    {row.hidden ? (
                      <span className="ml-2 text-xs font-semibold uppercase tracking-wide text-brand-black/45">
                        Hidden
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{row.serviceName ?? "—"}</td>
                  <td className="px-3 py-2">{row.authorizationNumber ?? "—"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {row.startDate} → {row.endDate}
                    <div className="text-xs text-brand-black/55">
                      {row.daysSinceEnded != null
                        ? `${row.daysSinceEnded} day(s) since ended`
                        : null}
                      {row.daysUntilEnding != null
                        ? `${row.daysUntilEnding} day(s) until ending`
                        : null}
                    </div>
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {row.approvedHours == null
                      ? "—"
                      : formatAuthorizationHoursAmount(row.approvedHours)}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {formatAuthorizationHoursAmount(row.billedHours)}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{hoursRemainingLabel(row)}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {formatExactHoursFromMinutes(row.totalHoursServedMinutes ?? 0)}
                  </td>
                  <td className="px-3 py-2">{row.specialistName ?? "—"}</td>
                  <td className="px-3 py-2">{row.officeName ?? "—"}</td>
                  <td className="px-3 py-2">
                    {row.counselorName ?? "—"}
                    {row.counselorEmail ? (
                      <div className="text-xs text-brand-black/55">{row.counselorEmail}</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    {row.renewalRequested ? (
                      <div>
                        <div className="font-medium text-brand-black">Requested</div>
                        <div className="text-xs text-brand-black/55">
                          {row.renewalRequestedAt
                            ? new Date(row.renewalRequestedAt).toLocaleString("en-US", {
                                timeZone: "America/New_York",
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })
                            : ""}
                          {row.renewalRequestedByName
                            ? ` · ${row.renewalRequestedByName}`
                            : ""}
                        </div>
                      </div>
                    ) : (
                      "—"
                    )}
                    {canManageMeta ? (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void postMeta(
                            row.renewalRequested ? "renewal_clear" : "renewal_request",
                            row
                          )
                        }
                        className="mt-1 text-xs font-medium text-brand-green hover:underline disabled:opacity-50"
                      >
                        {row.renewalRequested ? "Clear" : "Mark requested"}
                      </button>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-col gap-1">
                      {canActivate ? (
                        <button
                          type="button"
                          onClick={() => setActivateRow(row)}
                          className="text-left text-xs font-semibold text-brand-green hover:underline"
                        >
                          Activate new authorization
                        </button>
                      ) : null}
                      {canHide ? (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void postMeta(row.hidden ? "unhide" : "hide", row)
                          }
                          className="text-left text-xs font-medium text-brand-black/70 hover:underline disabled:opacity-50"
                        >
                          {row.hidden ? "Unhide" : "Hide"}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activateRow ? (
        <ActivateAuthorizationModal
          row={activateRow}
          serviceOptions={serviceOptions}
          onClose={() => setActivateRow(null)}
          onSaved={async () => {
            setActivateRow(null);
            await load();
          }}
        />
      ) : null}
    </div>
  );
}

function ActivateAuthorizationModal({
  row,
  serviceOptions,
  onClose,
  onSaved,
}: {
  row: EndedAuthorizationRow;
  serviceOptions: ServiceOption[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [authorizationNumber, setAuthorizationNumber] = useState("");
  const [serviceId, setServiceId] = useState(row.serviceId ?? serviceOptions[0]?.id ?? "");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [authorizedHours, setAuthorizedHours] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(row.clientId)}/authorizations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            authorizationNumber,
            serviceId,
            startDate,
            endDate,
            authorizedHours,
            notes,
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not activate authorization");
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not activate authorization");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
        <h2 className="text-lg font-semibold text-brand-black">Activate new authorization</h2>
        <p className="mt-1 text-sm text-brand-black/70">
          {row.clientName}
          {row.serviceName ? ` · prior service ${row.serviceName}` : ""}
        </p>
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Authorization #</span>
            <input
              value={authorizationNumber}
              onChange={(e) => setAuthorizationNumber(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Service</span>
            <select
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              required
              className="rounded-md border border-neutral-300 px-3 py-2"
            >
              {serviceOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Start date</span>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-md border border-neutral-300 px-3 py-2"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">End date</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded-md border border-neutral-300 px-3 py-2"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Authorized hours</span>
            <input
              value={authorizedHours}
              onChange={(e) => setAuthorizedHours(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2"
              placeholder="Optional"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Notes</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2"
              rows={2}
            />
          </label>
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !serviceId}
              className="rounded-lg bg-brand-green px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? "Saving…" : "Save authorization"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
