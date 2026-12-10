"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { displayServiceCatalogName } from "@wayfinder/branding";
import { intakeStatusLabel, referralStageLabel } from "@wayfinder/supabase/referral-labels";
import { serviceAllowsAuthorizationHoursAndEndDateFields } from "@wayfinder/supabase/referral-authorization-fields";
import { ManualReferralModal } from "@/components/manual-referral-modal";
import { ReferralFieldSpecialistSelect } from "@/components/referral-field-specialist-select";
import { BeginNewServiceModal } from "@/components/begin-new-service-modal";
import { ReferralReturningClientPanel } from "@/components/referral-returning-client-panel";
import { confirmDiscardReferral } from "@/lib/referral-discard-prompt";

type ReferralRow = {
  id: string;
  full_name: string | null;
  contact_email: string | null;
  intake_status: string;
  referral_state: string | null;
  referred_at: string | null;
  intake_status_changed_at?: string | null;
  created_at?: string | null;
  counselor_id: string | null;
  counselorName: string | null;
  serviceName: string | null;
  stageName: string | null;
  authorization_number: string | null;
  authorized_hours?: number | null;
  authorization_end_date?: string | null;
  office_id: string | null;
  hasEsAssignment: boolean;
  fieldAssigneeUserId: string | null;
  prior_client_id?: string | null;
  possibleDuplicates: Array<{
    id: string;
    full_name: string | null;
    archived_at?: string | null;
    priorOutcomeLabel?: string | null;
    matchedFields?: string[];
    current_service_id?: string | null;
  }>;
  current_service_id?: string | null;
};

type TimeFilter = "all" | "48h" | "7d" | "30d" | "90d" | "ytd";

const TIME_OPTIONS: Array<{ value: TimeFilter; label: string }> = [
  { value: "all", label: "All Time" },
  { value: "48h", label: "Last 48 Hours" },
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
  { value: "90d", label: "Last 90 Days" },
  { value: "ytd", label: "Year To Date" },
];

function stageForRow(c: ReferralRow): string {
  return referralStageLabel({
    intakeStatus: c.intake_status,
    stageTitle: c.stageName,
  });
}

function referredMs(c: ReferralRow): number {
  const raw = c.referred_at ?? c.intake_status_changed_at ?? c.created_at;
  return raw ? new Date(raw).getTime() : 0;
}

function timeCutoff(filter: TimeFilter): number | null {
  if (filter === "all") return null;
  const now = Date.now();
  if (filter === "48h") return now - 48 * 60 * 60 * 1000;
  if (filter === "7d") return now - 7 * 24 * 60 * 60 * 1000;
  if (filter === "30d") return now - 30 * 24 * 60 * 60 * 1000;
  if (filter === "90d") return now - 90 * 24 * 60 * 60 * 1000;
  // Year to date
  return new Date(new Date().getFullYear(), 0, 1).getTime();
}

function CounselorFilter({
  counselors,
  value,
  onChange,
}: {
  counselors: Array<{ id: string; name: string }>;
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const selectedName = counselors.find((c) => c.id === value)?.name ?? "";

  useEffect(() => {
    if (!open) setQuery(selectedName);
  }, [open, selectedName]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return counselors;
    return counselors.filter((c) => c.name.toLowerCase().includes(q));
  }, [counselors, query]);

  return (
    <div ref={rootRef} className="relative min-w-[14rem] flex-1">
      <label className="block text-xs font-medium text-brand-black/70">Counselor</label>
      <input
        type="search"
        className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
        placeholder="Search counselors…"
        value={open ? query : selectedName || query}
        onFocus={() => {
          setOpen(true);
          setQuery(selectedName);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          if (!e.target.value.trim()) onChange("");
        }}
        autoComplete="off"
      />
      {open ? (
        <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-neutral-200 bg-white py-1 shadow-lg">
          <li>
            <button
              type="button"
              className="w-full px-3 py-2 text-left text-sm hover:bg-neutral-50"
              onClick={() => {
                onChange("");
                setQuery("");
                setOpen(false);
              }}
            >
              All Counselors
            </button>
          </li>
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-sm text-brand-black/50">No matches</li>
          ) : (
            filtered.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={`w-full px-3 py-2 text-left text-sm hover:bg-neutral-50 ${
                    c.id === value ? "bg-brand-green/10 font-medium text-brand-green" : ""
                  }`}
                  onClick={() => {
                    onChange(c.id);
                    setQuery(c.name);
                    setOpen(false);
                  }}
                >
                  {c.name}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

type PriorEnrollmentMatch = {
  id: string;
  full_name: string | null;
  archived_at: string | null;
  outcomeLabel: string | null;
};

export function ReferralQueueWorkspace() {
  const searchParams = useSearchParams();
  const [clients, setClients] = useState<ReferralRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [includeActive, setIncludeActive] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [authById, setAuthById] = useState<Record<string, string>>({});
  const [authorizedHoursById, setAuthorizedHoursById] = useState<Record<string, string>>({});
  const [authorizationEndDateById, setAuthorizationEndDateById] = useState<Record<string, string>>(
    {}
  );
  const [overrideById, setOverrideById] = useState<Record<string, string>>({});

  const [clientQuery, setClientQuery] = useState("");
  const [counselorId, setCounselorId] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [serviceFilter, setServiceFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [directReferralAssignEnabled, setDirectReferralAssignEnabled] = useState(false);
  const [canAssignFieldSpecialist, setCanAssignFieldSpecialist] = useState(false);
  const [assigneeById, setAssigneeById] = useState<Record<string, string>>({});
  const [beginNewServicePriorId, setBeginNewServicePriorId] = useState<string | null>(null);
  const [canAddAuthorizationToExisting, setCanAddAuthorizationToExisting] = useState(false);
  const [canCreateOrActivate, setCanCreateOrActivate] = useState(false);
  const [addAuthTarget, setAddAuthTarget] = useState<{
    referralId: string;
    existingClientId: string;
    existingName: string;
    serviceId: string;
  } | null>(null);
  const [addAuthNumber, setAddAuthNumber] = useState("");
  const [addAuthStart, setAddAuthStart] = useState("");
  const [addAuthEnd, setAddAuthEnd] = useState("");
  const [addAuthHours, setAddAuthHours] = useState("");
  const [addAuthBusy, setAddAuthBusy] = useState(false);

  const [searchForApi, setSearchForApi] = useState("");
  const [priorMatches, setPriorMatches] = useState<PriorEnrollmentMatch[]>([]);
  const [priorSearching, setPriorSearching] = useState(false);

  useEffect(() => {
    const priorId = (searchParams.get("priorClientId") ?? "").trim();
    if (priorId) {
      setBeginNewServicePriorId(priorId);
    }
  }, [searchParams]);

  useEffect(() => {
    const trimmed = clientQuery.trim();
    const handle = window.setTimeout(() => {
      setSearchForApi(trimmed.length >= 2 ? trimmed : "");
    }, 300);
    return () => window.clearTimeout(handle);
  }, [clientQuery]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (includeActive) params.set("includeActive", "1");
      if (searchForApi.length >= 2) params.set("q", searchForApi);
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await fetch(`/api/referrals${qs}`);
      const data = (await res.json()) as {
        clients?: ReferralRow[];
        error?: string;
        directReferralAssignEnabled?: boolean;
        canAssignFieldSpecialist?: boolean;
        canAddAuthorizationToExisting?: boolean;
        canCreateOrActivateClients?: boolean;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load");
      const list = data.clients ?? [];
      setClients(list);
      setDirectReferralAssignEnabled(data.directReferralAssignEnabled === true);
      setCanAssignFieldSpecialist(data.canAssignFieldSpecialist === true);
      setCanAddAuthorizationToExisting(data.canAddAuthorizationToExisting === true);
      setCanCreateOrActivate(data.canCreateOrActivateClients === true);
      setAssigneeById((prev) => {
        const next = { ...prev };
        for (const c of list) {
          if (c.fieldAssigneeUserId) {
            next[c.id] = c.fieldAssigneeUserId;
          }
        }
        return next;
      });
      setAuthorizedHoursById((prev) => {
        const next = { ...prev };
        for (const c of list) {
          if (next[c.id] !== undefined) continue;
          next[c.id] =
            c.authorized_hours == null || Number.isNaN(Number(c.authorized_hours))
              ? ""
              : String(c.authorized_hours);
        }
        return next;
      });
      setAuthorizationEndDateById((prev) => {
        const next = { ...prev };
        for (const c of list) {
          if (next[c.id] !== undefined) continue;
          next[c.id] = (c.authorization_end_date ?? "").slice(0, 10);
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [includeActive, searchForApi]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (searchForApi.length < 2) {
      setPriorMatches([]);
      return;
    }
    let cancelled = false;
    setPriorSearching(true);
    void (async () => {
      try {
        const res = await fetch(
          `/api/referrals/returning-clients?q=${encodeURIComponent(searchForApi)}`
        );
        const data = (await res.json()) as { clients?: PriorEnrollmentMatch[] };
        if (!cancelled) {
          setPriorMatches(res.ok ? (data.clients ?? []) : []);
        }
      } catch {
        if (!cancelled) setPriorMatches([]);
      } finally {
        if (!cancelled) setPriorSearching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchForApi]);

  const counselorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      if (c.counselor_id && c.counselorName) {
        map.set(c.counselor_id, c.counselorName);
      } else if (c.counselorName) {
        map.set(`name:${c.counselorName}`, c.counselorName);
      }
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [clients]);

  const serviceOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of clients) {
      const label = displayServiceCatalogName(c.serviceName);
      if (label) set.add(label);
    }
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [clients]);

  const stageOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of clients) set.add(stageForRow(c));
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [clients]);

  const filteredClients = useMemo(() => {
    const cutoff = timeCutoff(timeFilter);
    const q = clientQuery.trim().toLowerCase();
    const serverSearchActive = searchForApi.length >= 2;
    const copy = clients.filter((c) => {
      if (q && !serverSearchActive) {
        const id = c.id.toLowerCase();
        const name = (c.full_name ?? "").toLowerCase();
        const email = (c.contact_email ?? "").toLowerCase();
        const auth = (c.authorization_number ?? "").toLowerCase();
        if (
          id !== q &&
          !id.includes(q) &&
          !name.includes(q) &&
          !email.includes(q) &&
          !auth.includes(q)
        ) {
          return false;
        }
      }
      if (counselorId) {
        if (counselorId.startsWith("name:")) {
          if (c.counselorName !== counselorId.slice(5)) return false;
        } else if (c.counselor_id !== counselorId) {
          return false;
        }
      }
      if (stateFilter && (c.referral_state || "") !== stateFilter) return false;
      if (
        serviceFilter &&
        displayServiceCatalogName(c.serviceName) !== serviceFilter
      ) {
        return false;
      }
      if (stageFilter && stageForRow(c) !== stageFilter) return false;
      if (cutoff != null) {
        const t = referredMs(c);
        if (!t || t < cutoff) return false;
      }
      return true;
    });
    copy.sort((a, b) => referredMs(a) - referredMs(b));
    return copy;
  }, [
    clients,
    clientQuery,
    searchForApi,
    counselorId,
    stateFilter,
    serviceFilter,
    stageFilter,
    timeFilter,
  ]);

  const hasFilters =
    Boolean(clientQuery.trim() || counselorId || stateFilter || serviceFilter || stageFilter) ||
    timeFilter !== "all";

  function authReady(clientId: string, row: ReferralRow): boolean {
    const auth = (authById[clientId] ?? row.authorization_number ?? "").trim();
    const override = (overrideById[clientId] ?? "").trim();
    return Boolean(auth || override);
  }

  function assigneeReady(clientId: string, row: ReferralRow): boolean {
    if (!directReferralAssignEnabled) return true;
    return Boolean((assigneeById[clientId] ?? row.fieldAssigneeUserId ?? "").trim());
  }

  async function saveFieldSpecialist(clientId: string, userId: string) {
    setAssigneeById((prev) => ({ ...prev, [clientId]: userId }));
    setBusyId(clientId);
    setError(null);
    try {
      const res = await fetch("/api/referrals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          action: "assign_field_specialist",
          fieldSpecialistUserId: userId,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not save assignment");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save assignment");
    } finally {
      setBusyId(null);
    }
  }

  async function saveAuthorization(clientId: string) {
    setBusyId(clientId);
    setError(null);
    try {
      const row = clients.find((c) => c.id === clientId);
      const showAuthHours = serviceAllowsAuthorizationHoursAndEndDateFields(row?.serviceName);
      const res = await fetch("/api/referrals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          action: "update_info",
          info: {
            authorizationNumber: authById[clientId] ?? "",
            ...(showAuthHours
              ? {
                  authorizedHours: authorizedHoursById[clientId] ?? "",
                  authorizationEndDate: authorizationEndDateById[clientId] ?? "",
                }
              : {}),
          },
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not save authorization");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save authorization");
    } finally {
      setBusyId(null);
    }
  }

  async function runAction(
    clientId: string,
    action: "pending_authorization" | "activate" | "discard" | "link_prior",
    extra?: { priorClientId?: string | null }
  ) {
    setBusyId(clientId);
    setError(null);
    try {
      const res = await fetch("/api/referrals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          action,
          authorizationNumber: authById[clientId] ?? "",
          overrideReason: overrideById[clientId] ?? "",
          priorClientId: extra?.priorClientId,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Action failed");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  async function submitAddAuthToExisting() {
    if (!addAuthTarget) return;
    if (!addAuthTarget.serviceId) {
      setError("Existing client is missing a current service — cannot renew here.");
      return;
    }
    if (!addAuthStart.trim()) {
      setError("Start date is required.");
      return;
    }
    setAddAuthBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/referrals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: addAuthTarget.referralId,
          action: "add_authorization_to_existing",
          existingClientId: addAuthTarget.existingClientId,
          serviceId: addAuthTarget.serviceId,
          authorizationNumber: addAuthNumber,
          startDate: addAuthStart,
          endDate: addAuthEnd,
          authorizedHours: addAuthHours,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not add authorization");
      setAddAuthTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add authorization");
    } finally {
      setAddAuthBusy(false);
    }
  }

  const listExportHref =
    filteredClients.length > 0
      ? `/api/exports/referrals/pdf?ids=${filteredClients.map((c) => c.id).join(",")}`
      : null;

  function clearFilters() {
    setClientQuery("");
    setCounselorId("");
    setStateFilter("");
    setServiceFilter("");
    setStageFilter("");
    setTimeFilter("all");
  }

  return (
    <div className="mt-6 space-y-4">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="inline-flex max-w-xl items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={includeActive}
            onChange={(e) => setIncludeActive(e.target.checked)}
          />
          <span>
            Include active pipeline referrals (authorized / assigned ES·TS). Does not include closed
            or completed prior enrollments.
          </span>
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-neutral-200 px-3 py-1.5 font-medium text-brand-green hover:bg-neutral-50"
          >
            Refresh
          </button>
          {listExportHref ? (
            <a
              href={listExportHref}
              className="rounded-lg border border-neutral-200 px-3 py-1.5 font-medium text-brand-green hover:bg-neutral-50"
            >
              Export List PDF
            </a>
          ) : null}
          {canCreateOrActivate ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="rounded-lg bg-brand-green px-3 py-1.5 font-semibold text-white hover:bg-brand-green/90"
            >
              Create Referral
            </button>
          ) : null}
        </div>
      </div>

      {canCreateOrActivate ? (
        <ManualReferralModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            void load();
          }}
        />
      ) : null}

      {canCreateOrActivate ? (
        <ReferralReturningClientPanel
          onOpenBeginNewService={(priorClientId) => setBeginNewServicePriorId(priorClientId)}
        />
      ) : null}

      {canCreateOrActivate && searchForApi.length >= 2 && priorSearching ? (
        <p className="text-sm text-brand-black/60">Searching prior enrollments…</p>
      ) : null}

      {canCreateOrActivate && searchForApi.length >= 2 && !priorSearching && priorMatches.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-brand-black">
          <p className="font-semibold">Prior enrollments (not in this queue)</p>
          <p className="mt-1 text-brand-black/70">
            These clients finished or closed a prior service. Choose one to start{" "}
            <strong>Begin New Service</strong> — the queue search above only lists open referrals.
          </p>
          <ul className="mt-3 space-y-2">
            {priorMatches.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {row.full_name || row.id}
                  {row.outcomeLabel ? ` · ${row.outcomeLabel}` : ""}
                </span>
                <button
                  type="button"
                  className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-green/90"
                  onClick={() => setBeginNewServicePriorId(row.id)}
                >
                  Begin New Service
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canCreateOrActivate ? (
        <BeginNewServiceModal
          priorClientId={beginNewServicePriorId}
          onClose={() => setBeginNewServicePriorId(null)}
          onCreated={() => void load()}
        />
      ) : null}

      {addAuthTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-neutral-200 bg-white p-5 shadow-lg">
            <h3 className="text-lg font-semibold text-brand-black">
              Add authorization to existing client
            </h3>
            <p className="mt-2 text-sm text-brand-black/70">
              Renews authorization on{" "}
              <span className="font-medium">{addAuthTarget.existingName}</span>. This referral row
              will be discarded as a merged duplicate so no second client stays active.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm sm:col-span-2">
                <span className="font-medium">Authorization number</span>
                <input
                  className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                  value={addAuthNumber}
                  onChange={(e) => setAddAuthNumber(e.target.value)}
                  disabled={addAuthBusy}
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium">Start date</span>
                <input
                  type="date"
                  required
                  className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                  value={addAuthStart}
                  onChange={(e) => setAddAuthStart(e.target.value)}
                  disabled={addAuthBusy}
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium">End date (optional)</span>
                <input
                  type="date"
                  className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                  value={addAuthEnd}
                  onChange={(e) => setAddAuthEnd(e.target.value)}
                  disabled={addAuthBusy}
                />
              </label>
              <label className="block text-sm sm:col-span-2">
                <span className="font-medium">Authorized hours (optional)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                  value={addAuthHours}
                  onChange={(e) => setAddAuthHours(e.target.value)}
                  disabled={addAuthBusy}
                />
              </label>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={addAuthBusy}
                className="rounded-lg border border-neutral-200 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50"
                onClick={() => setAddAuthTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={addAuthBusy}
                className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-green/90 disabled:opacity-50"
                onClick={() => void submitAddAuthToExisting()}
              >
                {addAuthBusy ? "Saving…" : "Save authorization & discard referral"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className="text-sm font-semibold text-brand-black">Filters</p>
          {hasFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="text-sm font-medium text-brand-green hover:underline"
            >
              Clear Filters
            </button>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-3">
          <label className="min-w-[14rem] flex-1 text-xs font-medium text-brand-black/70">
            Client
            <input
              type="search"
              className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              placeholder="Search name, email, or auth #…"
              value={clientQuery}
              onChange={(e) => setClientQuery(e.target.value)}
              autoComplete="off"
            />
          </label>
          <CounselorFilter
            counselors={counselorOptions}
            value={counselorId}
            onChange={setCounselorId}
          />
          <label className="min-w-[8rem] text-xs font-medium text-brand-black/70">
            State
            <select
              className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
            >
              <option value="">All States</option>
              <option value="GA">GA</option>
            </select>
          </label>
          <label className="min-w-[12rem] flex-1 text-xs font-medium text-brand-black/70">
            Service
            <select
              className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
            >
              <option value="">All Services</option>
              {serviceOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-[10rem] flex-1 text-xs font-medium text-brand-black/70">
            Stage
            <select
              className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
            >
              <option value="">All Stages</option>
              {stageOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-[10rem] text-xs font-medium text-brand-black/70">
            Time
            <select
              className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              value={timeFilter}
              onChange={(e) => setTimeFilter(e.target.value as TimeFilter)}
            >
              {TIME_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-3 text-xs text-brand-black/55">
          Newest referrals first
          {!loading ? ` · ${filteredClients.length} of ${clients.length}` : ""}
          {hasFilters ? " (filtered)" : ""}
          {clientQuery.trim() && searchForApi.length >= 2 && timeFilter !== "all"
            ? " · Set Time to All Time if a search result is missing"
            : ""}
        </p>
      </div>

      {canAssignFieldSpecialist && !directReferralAssignEnabled ? (
        <p className="rounded-lg border border-brand-gold/40 bg-amber-50/80 px-4 py-3 text-sm text-brand-black">
          Assign ES/TS below anytime. To require assignment before activation, skip Intake Calls, and
          hide hospitality intake, turn on{" "}
          <strong>Direct referral assign</strong> in Super Admin → Feature Toggles (after the DB
          migration is applied).
        </p>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-brand-black/60">Loading referrals…</p>
      ) : filteredClients.length === 0 ? (
        <p className="text-sm text-brand-black/60">
          {clients.length === 0
            ? "No referrals in the queue."
            : "No referrals match the current filters."}
        </p>
      ) : (
        <ul className="space-y-4">
          {filteredClients.map((c) => (
            <li
              key={c.id}
              className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <Link
                    href={`/dashboard/referrals/${c.id}`}
                    className="text-lg font-semibold text-brand-green hover:underline"
                  >
                    {c.full_name || c.contact_email || c.id}
                  </Link>
                  <p className="mt-1 text-sm text-brand-black/70">
                    {stageForRow(c)}
                    {c.referral_state ? ` · ${c.referral_state}` : ""}
                    {c.serviceName ? ` · ${displayServiceCatalogName(c.serviceName)}` : ""}
                    {c.counselorName ? ` · Counselor: ${c.counselorName}` : ""}
                  </p>
                  <p className="text-xs text-brand-black/50">
                    {intakeStatusLabel(c.intake_status)}
                    {c.referred_at
                      ? ` · Referred ${new Date(c.referred_at).toLocaleString()}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {c.hasEsAssignment ? (
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-brand-black/70">
                      ES Assigned
                    </span>
                  ) : null}
                  <a
                    href={`/api/exports/referrals/pdf?clientId=${encodeURIComponent(c.id)}`}
                    className="rounded-lg border border-neutral-200 px-2.5 py-1 text-xs font-medium text-brand-green hover:bg-neutral-50"
                  >
                    Export PDF
                  </a>
                </div>
              </div>

              {c.possibleDuplicates.length > 0 ? (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                  <p>
                    Possible Duplicate Of{" "}
                    {c.possibleDuplicates.map((d) => d.full_name || d.id).join(", ")}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {c.possibleDuplicates.map((d) => {
                      const linked = c.prior_client_id === d.id;
                      const closed = Boolean(d.archived_at);
                      const priorLabel = d.priorOutcomeLabel?.trim();
                      const matched =
                        (d.matchedFields ?? [])
                          .map((f) =>
                            f === "date_of_birth"
                              ? "DOB"
                              : f === "office"
                                ? "office/referral source"
                                : f
                          )
                          .join(", ") || null;
                      return (
                        <li key={d.id} className="flex flex-wrap items-center gap-2">
                          <span>
                            {d.full_name || d.id}
                            {matched ? ` — matched on ${matched}` : ""}
                            {closed
                              ? priorLabel
                                ? ` (${priorLabel})`
                                : " (prior enrollment closed)"
                              : " (active enrollment)"}
                            {linked ? " — linked as previous enrollment" : ""}
                          </span>
                          {closed ? (
                            canCreateOrActivate ? (
                              <>
                                <button
                                  type="button"
                                  className="rounded border border-brand-green/40 bg-white px-2 py-0.5 text-xs font-medium text-brand-green hover:bg-brand-green/10"
                                  onClick={() => setBeginNewServicePriorId(d.id)}
                                >
                                  Begin New Service
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === c.id}
                                  title={
                                    linked
                                      ? "Clear the earlier enrollment link"
                                      : "Keep this referral as its own record and point prior_client_id at the archived enrollment (does not reactivate or merge)"
                                  }
                                  className="rounded border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium hover:bg-amber-100 disabled:opacity-50"
                                  onClick={() =>
                                    void runAction(c.id, "link_prior", {
                                      priorClientId: linked ? null : d.id,
                                    })
                                  }
                                >
                                  {linked
                                    ? "Clear earlier enrollment link"
                                    : "Link to earlier enrollment"}
                                </button>
                              </>
                            ) : null
                          ) : canAddAuthorizationToExisting ? (
                            <button
                              type="button"
                              className="rounded border border-brand-green/40 bg-white px-2 py-0.5 text-xs font-medium text-brand-green hover:bg-brand-green/10"
                              onClick={() => {
                                setAddAuthTarget({
                                  referralId: c.id,
                                  existingClientId: d.id,
                                  existingName: d.full_name || d.id,
                                  serviceId:
                                    (d as { current_service_id?: string | null }).current_service_id ||
                                    c.current_service_id ||
                                    "",
                                });
                                setAddAuthNumber(authById[c.id] ?? c.authorization_number ?? "");
                                setAddAuthStart("");
                                setAddAuthEnd(authorizationEndDateById[c.id] ?? "");
                                setAddAuthHours(authorizedHoursById[c.id] ?? "");
                              }}
                            >
                              Add authorization to existing client
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <label className="text-sm">
                  <span className="font-medium">Authorization #</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                    value={authById[c.id] ?? c.authorization_number ?? ""}
                    onChange={(e) =>
                      setAuthById((prev) => ({ ...prev, [c.id]: e.target.value }))
                    }
                  />
                </label>
                <label className="text-sm">
                  <span className="font-medium">Activate Override Reason</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                    placeholder="Required if no authorization #"
                    value={overrideById[c.id] ?? ""}
                    onChange={(e) =>
                      setOverrideById((prev) => ({ ...prev, [c.id]: e.target.value }))
                    }
                  />
                </label>
                {serviceAllowsAuthorizationHoursAndEndDateFields(c.serviceName) ? (
                  <>
                    <label className="text-sm">
                      <span className="font-medium">Authorized hours (optional)</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                        placeholder="e.g. 40"
                        value={authorizedHoursById[c.id] ?? ""}
                        onChange={(e) =>
                          setAuthorizedHoursById((prev) => ({
                            ...prev,
                            [c.id]: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="text-sm">
                      <span className="font-medium">Authorization end date (optional)</span>
                      <input
                        type="date"
                        className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2"
                        value={authorizationEndDateById[c.id] ?? ""}
                        onChange={(e) =>
                          setAuthorizationEndDateById((prev) => ({
                            ...prev,
                            [c.id]: e.target.value,
                          }))
                        }
                      />
                    </label>
                  </>
                ) : null}
              </div>

              <div className="mt-2">
                <button
                  type="button"
                  disabled={busyId === c.id}
                  onClick={() => void saveAuthorization(c.id)}
                  className="rounded-lg border border-neutral-200 px-3 py-1 text-xs font-medium text-brand-black hover:bg-neutral-50 disabled:opacity-50"
                >
                  Save authorization
                </button>
              </div>

              {canAssignFieldSpecialist ? (
                <div className="mt-3 max-w-md">
                  <ReferralFieldSpecialistSelect
                    officeId={c.office_id}
                    value={assigneeById[c.id] ?? c.fieldAssigneeUserId ?? ""}
                    disabled={busyId === c.id}
                    onChange={(userId) => {
                      if (userId) void saveFieldSpecialist(c.id, userId);
                    }}
                  />
                  <p className="mt-1 text-xs text-brand-black/55">
                    Supervisor is set automatically from the specialist you choose.
                  </p>
                </div>
              ) : null}

              {canCreateOrActivate ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void runAction(c.id, "pending_authorization")}
                    className="rounded-lg border border-neutral-200 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50"
                  >
                    Pending Authorization
                  </button>
                  <button
                    type="button"
                    disabled={
                      busyId === c.id ||
                      (directReferralAssignEnabled &&
                        (!authReady(c.id, c) || !assigneeReady(c.id, c)))
                    }
                    title={
                      directReferralAssignEnabled && !authReady(c.id, c)
                        ? "Enter authorization # or an override reason"
                        : directReferralAssignEnabled && !assigneeReady(c.id, c)
                          ? "Assign an ES or TS first"
                          : undefined
                    }
                    onClick={() => void runAction(c.id, "activate")}
                    className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-green/90 disabled:opacity-50"
                  >
                    Activate First Stage
                  </button>
                </div>
              ) : null}

              <div className="mt-6 border-t border-neutral-200 pt-4">
                <p className="mb-2 text-xs text-brand-black/55">
                  Discarding hides this referral from the queue until restored.
                </p>
                <button
                  type="button"
                  disabled={busyId === c.id}
                  onClick={() => {
                    if (confirmDiscardReferral()) {
                      void runAction(c.id, "discard");
                    }
                  }}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
                >
                  Discard referral
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
