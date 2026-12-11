"use client";

import type {
  PortalBootstrap,
  PortalWorkspaceConfig,
} from "@/lib/portal-data";
import { activityLogDetailText, type ActivityLogRow } from "@/lib/portal-activity-log";
import { formatPortalDateTime } from "@/lib/portal-datetime";
import {
  clientDisplayName,
  personDisplayName,
} from "@wayfinder/branding";
import { isArchivedClient, isTerminalStageTitle } from "@wayfinder/supabase/client-archive";
import type { CounselorOption } from "@/app/dashboard/clients/add-client-modal";
import { ClientListRow } from "@/components/client-list-row";
import {
  ClientListPaginationControls,
  useClientListPagination,
} from "@/components/client-list-pagination";
import { OfficeDirectoryList } from "@/components/office-directory-list";
import { OfficeDistrictRegionSelect } from "@/components/office-district-region-select";
import {
  buildOfficeDisplayName,
  coerceDistrictOrRegionForState,
  defaultDistrictOrRegionForState,
  inferDistrictOrRegionFromOffice,
  officeBaseName,
} from "@/lib/office-directory";
import {
  PortalNav,
  isActivityLogsNav,
  isOfficesCounselorsNav,
  isOfficesGvraSupervisorsNav,
  isTeamEsNav,
  isTeamSupervisorsNav,
  type PortalNavState,
} from "@/components/portal-nav";
import { friendlyClientError, USER_FACING_SYSTEM_ERROR } from "@wayfinder/supabase/error-log";
import { roleDisplayName } from "@wayfinder/supabase/roles";
import { clientRecordMatchesTextSearch } from "@wayfinder/supabase/prior-enrollment-search";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clientPipelineWhere,
  CLIENT_PIPELINE_WHERE_LABELS,
  type ClientPipelineWhere,
} from "@/lib/client-pipeline-where";
import { portalServiceSelectOptions } from "@/lib/service-offerings";
import { SuperAdminIntegrationsStrip } from "@/components/super-admin-integrations-strip";
import dynamic from "next/dynamic";

type PortalMode = "super_admin" | "admin" | "supervisor";

const AddClientModal = dynamic(
  () =>
    import("@/app/dashboard/clients/add-client-modal").then(
      (module) => module.AddClientModal
    ),
  { ssr: false }
);
const AdminContactLogTimeEditModal = dynamic(
  () =>
    import("@/components/admin-contact-log-time-edit-modal").then(
      (module) => module.AdminContactLogTimeEditModal
    ),
  { ssr: false }
);
const AdminMessageAuditPanel = dynamic(
  () =>
    import("@/components/admin-message-audit-panel").then(
      (module) => module.AdminMessageAuditPanel
    ),
  { ssr: false }
);
const ClientDetailDrawer = dynamic(
  () =>
    import("@/components/client-detail-drawer").then(
      (module) => module.ClientDetailDrawer
    ),
  { ssr: false }
);
const ClientImportPanel = dynamic(
  () =>
    import("@/components/client-import-panel").then(
      (module) => module.ClientImportPanel
    ),
  { ssr: false }
);
const ErrorLogPanel = dynamic(
  () =>
    import("@/components/error-log-panel").then(
      (module) => module.ErrorLogPanel
    ),
  { ssr: false }
);
const ClientProfileModal = dynamic(
  () =>
    import("@/components/client-profile-modal").then(
      (module) => module.ClientProfileModal
    ),
  { ssr: false }
);
const NaturalSupportModal = dynamic(
  () =>
    import("@/components/natural-support-modal").then(
      (module) => module.NaturalSupportModal
    ),
  { ssr: false }
);
const SupervisorWeekPack = dynamic(
  () =>
    import("@/components/supervisor-week-pack").then(
      (module) => module.SupervisorWeekPack
    ),
  { ssr: false }
);
const SupervisorTeamHoursPanel = dynamic(
  () =>
    import("@/components/supervisor-team-hours-panel").then(
      (module) => module.SupervisorTeamHoursPanel
    ),
  { ssr: false }
);
const DemoTrainingWorkspace = dynamic(
  () =>
    import("@/components/demo-training-workspace").then(
      (module) => module.DemoTrainingWorkspace
    ),
  { ssr: false }
);
const PayrollSettingsPanel = dynamic(
  () =>
    import("@/components/payroll-settings-panel").then(
      (module) => module.PayrollSettingsPanel
    ),
  { ssr: false }
);
const PreEtsSettingsPanel = dynamic(
  () =>
    import("@/components/pre-ets-settings-panel").then(
      (module) => module.PreEtsSettingsPanel
    ),
  { ssr: false }
);
const IjpBillingSettingsPanel = dynamic(
  () =>
    import("@/components/ijp-billing-settings-panel").then(
      (module) => module.IjpBillingSettingsPanel
    ),
  { ssr: false }
);
const KraBillableSettingsPanel = dynamic(
  () =>
    import("@/components/kra-billable-settings-panel").then(
      (module) => module.KraBillableSettingsPanel
    ),
  { ssr: false }
);
const ReferralTrainingPhasePanel = dynamic(
  () =>
    import("@/components/referral-training-phase-panel").then(
      (module) => module.ReferralTrainingPhasePanel
    ),
  { ssr: false }
);
const FeatureTogglesPanel = dynamic(
  () =>
    import("@/components/feature-toggles-panel").then(
      (module) => module.FeatureTogglesPanel
    ),
  { ssr: false }
);
const ServiceOfferingsPanel = dynamic(
  () =>
    import("@/components/service-offerings-panel").then(
      (module) => module.ServiceOfferingsPanel
    ),
  { ssr: false }
);
const EmailTemplatesPanel = dynamic(
  () =>
    import("@/components/email-templates-panel").then(
      (module) => module.EmailTemplatesPanel
    ),
  { ssr: false }
);
const PtoSettingsPanel = dynamic(
  () =>
    import("@/components/pto-settings-panel").then(
      (module) => module.PtoSettingsPanel
    ),
  { ssr: false }
);
const WrtCurriculumPanel = dynamic(
  () =>
    import("@/components/wrt-curriculum-panel").then(
      (module) => module.WrtCurriculumPanel
    ),
  { ssr: false }
);
const CounselorMergePanel = dynamic(
  () =>
    import("@/components/counselor-merge-panel").then(
      (module) => module.CounselorMergePanel
    ),
  { ssr: false }
);
const PortalSetupChecklist = dynamic(
  () =>
    import("@/components/portal-setup-checklist").then(
      (module) => module.PortalSetupChecklist
    ),
  { ssr: false }
);

type Props = {
  mode: PortalMode;
  title: string;
  subtitle: string;
  initialNav?: PortalNavState;
  initialConfig?: PortalWorkspaceConfig;
};

type ConfigResponse = PortalWorkspaceConfig;

export function PortalWorkspace({
  mode,
  title,
  subtitle,
  initialNav,
  initialConfig,
}: Props) {
  const [nav, setNav] = useState<PortalNavState>(initialNav ?? { primary: "clients" });
  const [config, setConfig] = useState<ConfigResponse | null>(
    initialConfig ?? null
  );
  const [logs, setLogs] = useState<ActivityLogRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filterEs, setFilterEs] = useState("");
  const [filterClient, setFilterClient] = useState("");
  const [filterOffice, setFilterOffice] = useState("");
  const [newOfficeName, setNewOfficeName] = useState("");
  const [newOfficeState, setNewOfficeState] = useState("GA");
  const [newOfficeDistrictOrRegion, setNewOfficeDistrictOrRegion] = useState("District 1");
  const [newOfficeCity, setNewOfficeCity] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [assignRole, setAssignRole] = useState("admin");
  const [addClientOpen, setAddClientOpen] = useState(false);
  const [clientFilterOffice, setClientFilterOffice] = useState("");
  const [clientFilterEs, setClientFilterEs] = useState("");
  const [clientFilterCounselor, setClientFilterCounselor] = useState("");
  const [clientFilterSupervisorId, setClientFilterSupervisorId] = useState("");
  const [clientWhere, setClientWhere] = useState<"" | ClientPipelineWhere>("");
  const [clientLegacyFilter, setClientLegacyFilter] = useState<"all" | "billable" | "legacy">(
    "all"
  );
  const [clientSearch, setClientSearch] = useState("");
  const [staffProfile, setStaffProfile] = useState<{
    title: string;
    name: string;
    email: string | null;
    role: string;
    offices: string;
    active: boolean;
  } | null>(null);
  const [newEsName, setNewEsName] = useState("");
  const [newEsEmail, setNewEsEmail] = useState("");
  const [newEsOfficeIds, setNewEsOfficeIds] = useState<string[]>([]);
  const [newEsSilentAdd, setNewEsSilentAdd] = useState(false);
  const [newEsRole, setNewEsRole] = useState<"es" | "transition_specialist">("es");
  const [newCounselorName, setNewCounselorName] = useState("");
  const [newCounselorEmail, setNewCounselorEmail] = useState("");
  const [newCounselorOfficeIds, setNewCounselorOfficeIds] = useState<string[]>([]);
  const [newCounselorSilentAdd, setNewCounselorSilentAdd] = useState(true);
  const [mergeSourceId, setMergeSourceId] = useState<string | null>(null);
  const [newSupervisorName, setNewSupervisorName] = useState("");
  const [newSupervisorEmail, setNewSupervisorEmail] = useState("");
  const [newSupervisorOfficeIds, setNewSupervisorOfficeIds] = useState<string[]>([]);
  const [newSupervisorSilentAdd, setNewSupervisorSilentAdd] = useState(false);
  const [newGvraSupervisorName, setNewGvraSupervisorName] = useState("");
  const [newGvraSupervisorEmail, setNewGvraSupervisorEmail] = useState("");
  const [newGvraSupervisorOfficeIds, setNewGvraSupervisorOfficeIds] = useState<string[]>([]);
  const [newGvraSupervisorSilentAdd, setNewGvraSupervisorSilentAdd] = useState(true);
  const [supportModalClient, setSupportModalClient] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const [profileModalClient, setProfileModalClient] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const [drawerClient, setDrawerClient] = useState<PortalBootstrap["clients"][number] | null>(
    null
  );
  const [contactLogTimeEdit, setContactLogTimeEdit] = useState<{
    id: string;
    clientLabel: string;
  } | null>(null);

  const canManageOrg = mode !== "supervisor";
  const canEditClients = canManageOrg;
  const canDeleteClients = canManageOrg;
  const [showArchivedClients, setShowArchivedClients] = useState(false);
  const [showRemovedEs, setShowRemovedEs] = useState(false);
  const [showRemovedAdmins, setShowRemovedAdmins] = useState(false);
  const canEditLogs = config?.canEditLogs ?? false;
  const canDeleteContactLogs = config?.canDeleteContactLogs ?? false;
  const canAssignAdmins = config?.canAssignAdmins ?? false;
  const isSuperAdminMode = mode === "super_admin";
  const b = config?.bootstrap;

  useEffect(() => {
    setNewOfficeDistrictOrRegion((current) =>
      coerceDistrictOrRegionForState(current, newOfficeState)
    );
  }, [newOfficeState]);

  const reload = useCallback(async () => {
    setError(null);
    const res = await fetch(`/api/portal/config?tier=${mode}`, { cache: "no-store" });
    const data = (await res.json()) as ConfigResponse & { error?: string };
    if (!res.ok) {
      setError(data.error ?? USER_FACING_SYSTEM_ERROR);
      return;
    }
    setConfig(data);
  }, [mode]);

  const reloadLogs = useCallback(async () => {
    const params = new URLSearchParams();
    if (filterEs) params.set("es", filterEs);
    if (filterClient) params.set("client", filterClient);
    if (filterOffice) params.set("office", filterOffice);
    const res = await fetch(`/api/portal/logs?${params.toString()}`);
    const data = (await res.json()) as { logs?: ActivityLogRow[]; error?: string };
    if (!res.ok) {
      setError(data.error ?? USER_FACING_SYSTEM_ERROR);
      return;
    }
    setLogs(data.logs ?? []);
  }, [filterEs, filterClient, filterOffice]);

  useEffect(() => {
    if (!initialConfig) void reload();
  }, [initialConfig, reload]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("offices") === "counselors") {
      setNav({ primary: "offices", offices: "counselors" });
    }
    const officeFromUrl = params.get("clientOffice")?.trim();
    if (officeFromUrl) {
      setClientFilterOffice(officeFromUrl);
      setClientWhere("");
      setShowArchivedClients(false);
      setNav({ primary: "clients" });
    }
  }, []);

  useEffect(() => {
    if (isActivityLogsNav(nav)) {
      void reloadLogs();
    }
  }, [nav, reloadLogs]);

  const officeName = useMemo(() => {
    const map = new Map((b?.offices ?? []).map((o) => [o.id, o.name]));
    return (id: string | null) => {
      if (!id) return "—";
      return map.get(id) ?? "Removed office";
    };
  }, [b?.offices]);

  const esLabel = useMemo(() => {
    const map = new Map(Object.entries(b?.staffNameById ?? {}));
    return (id: string | null) => (id ? (map.get(id) ?? id) : "—");
  }, [b?.staffNameById]);

  const staffLabel = useMemo(() => {
    const map = new Map(Object.entries(b?.staffNameById ?? {}));
    return (id: string | null) => (id ? (map.get(id) ?? id) : "—");
  }, [b?.staffNameById]);

  const clientLabel = useMemo(() => {
    const map = new Map((b?.clients ?? []).map((c) => [c.id, clientDisplayName(c)]));
    return (id: string | null) => (id ? (map.get(id) ?? id) : "—");
  }, [b?.clients]);

  const counselorLabel = useMemo(() => {
    const map = new Map(
      (b?.counselors ?? []).map((c) => [
        c.id,
        personDisplayName({ full_name: c.full_name, id: c.id }),
      ])
    );
    return (id: string | null) => (id ? (map.get(id) ?? id) : "—");
  }, [b?.counselors]);

  const portalCounselors = useMemo((): CounselorOption[] => {
    if (!b) return [];
    const officeNameById = new Map(b.offices.map((o) => [o.id, o.name]));
    const activeById = new Map(b.counselorStaff.map((c) => [c.id, c.is_active]));
    return b.counselors.map((c) => {
      const officeIds = [
        ...new Set(
          [c.office_id, ...(c.office_ids ?? [])].filter(
            (id): id is string => typeof id === "string" && id.length > 0
          )
        ),
      ];
      return {
        id: c.id,
        full_name: c.full_name,
        office_id: c.office_id ?? officeIds[0] ?? "",
        office_ids: officeIds,
        offices: c.office_id ? { name: officeNameById.get(c.office_id) ?? "" } : null,
        is_active: activeById.get(c.id) !== false,
      };
    });
  }, [b]);

  useEffect(() => {
    if (!b || newGvraSupervisorOfficeIds.length > 0) return;
    const valdosta = b.offices.find((o) => o.name.toLowerCase().includes("valdosta"));
    if (valdosta) setNewGvraSupervisorOfficeIds([valdosta.id]);
  }, [b, newGvraSupervisorOfficeIds.length]);

  const visibleEsStaff = useMemo(() => {
    if (!b) return [];
    if (isSuperAdminMode && showRemovedEs) {
      return b.esStaff.filter((es) => es.is_removed);
    }
    return b.esStaff.filter((es) => !es.is_removed);
  }, [b, isSuperAdminMode, showRemovedEs]);

  /** Soft-removed / deactivated org-role accounts stay in DB; hide them from the default list. */
  const visibleAdmins = useMemo(() => {
    if (!b) return [];
    if (showRemovedAdmins) {
      return b.admins.filter((a) => a.is_removed || a.is_active === false);
    }
    return b.admins.filter((a) => !a.is_removed && a.is_active !== false);
  }, [b, showRemovedAdmins]);

  const supervisorEsIds = useMemo(() => {
    if (!b || !clientFilterSupervisorId) return null;
    return new Set(
      b.supervisorEsLinks
        .filter((l) => l.supervisor_user_id === clientFilterSupervisorId)
        .map((l) => l.es_user_id)
    );
  }, [b, clientFilterSupervisorId]);

  const filteredClients = useMemo(() => {
    if (!b) return [];
    const q = clientSearch.trim().toLowerCase();
    const showClosed = clientWhere === "closed" || showArchivedClients;
    return b.clients.filter((c) => {
      const where = clientPipelineWhere(c);
      if (
        (mode === "supervisor" || mode === "admin" || mode === "super_admin") &&
        !showClosed &&
        isArchivedClient(c.archived_at)
      ) {
        return false;
      }
      if (clientWhere && where !== clientWhere) return false;
      if (clientLegacyFilter === "legacy" && !c.show_legacy_badge) return false;
      if (clientLegacyFilter === "billable" && c.show_legacy_badge) return false;
      if (clientFilterOffice && c.office_id !== clientFilterOffice) return false;
      if (clientFilterEs && !c.es_user_ids.includes(clientFilterEs)) return false;
      if (clientFilterCounselor && c.counselor_id !== clientFilterCounselor) return false;
      if (supervisorEsIds && !c.es_user_ids.some((id) => supervisorEsIds.has(id))) return false;
      if (!q) return true;
      if (clientRecordMatchesTextSearch(c.full_name, c.contact_email, clientSearch)) {
        return true;
      }
      const hay = [c.service_name, c.stage_title, c.counselor_name]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    b,
    clientFilterOffice,
    clientFilterEs,
    clientFilterCounselor,
    clientLegacyFilter,
    clientSearch,
    clientWhere,
    mode,
    showArchivedClients,
    supervisorEsIds,
  ]);

  const {
    pageSize: clientPageSize,
    setPageSize: setClientPageSize,
    page: clientPage,
    setPage: setClientPage,
    totalPages: clientTotalPages,
    pageItems: pagedClients,
    totalCount: clientTotalCount,
  } = useClientListPagination(filteredClients);

  const [ijpSignatureFlags, setIjpSignatureFlags] = useState<Record<string, string>>({});
  const [ijpSignatureFlagsRefreshKey, setIjpSignatureFlagsRefreshKey] = useState(0);
  const [authorizationWarningFlags, setAuthorizationWarningFlags] = useState<
    Record<string, { label: string; tone: "none" | "info" | "warn" | "alert" }>
  >({});
  // Stable dependency: sliceClientListPage returns a new array every render, which would
  // re-fire this effect forever if we depended on pagedClients directly.
  const pagedClientIdsKey = useMemo(
    () => pagedClients.map((c) => c.id).join(","),
    [pagedClients]
  );

  useEffect(() => {
    const ids = pagedClientIdsKey ? pagedClientIdsKey.split(",") : [];
    if (ids.length === 0) {
      setIjpSignatureFlags({});
      setAuthorizationWarningFlags({});
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const [ijpRes, authRes] = await Promise.all([
          fetch("/api/ijp-attestation/signature-flags", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ clientIds: ids }),
            signal: controller.signal,
          }),
          fetch("/api/authorization-warnings/flags", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ clientIds: ids }),
            signal: controller.signal,
          }),
        ]);
        if (!ijpRes.ok) {
          // Failures (incl. 429) show no badges; do not retry-loop.
          if (!controller.signal.aborted) setIjpSignatureFlags({});
        } else {
          const data = (await ijpRes.json()) as { flags?: Record<string, string> };
          if (!controller.signal.aborted) setIjpSignatureFlags(data.flags ?? {});
        }
        if (!authRes.ok) {
          if (!controller.signal.aborted) setAuthorizationWarningFlags({});
        } else {
          const data = (await authRes.json()) as {
            flags?: Record<
              string,
              { label: string; tone: "none" | "info" | "warn" | "alert" }
            >;
          };
          if (!controller.signal.aborted) setAuthorizationWarningFlags(data.flags ?? {});
        }
      } catch {
        if (!controller.signal.aborted) {
          // Non-blocking — list still renders without badges.
          setIjpSignatureFlags({});
          setAuthorizationWarningFlags({});
        }
      }
    })();
    return () => controller.abort();
  }, [pagedClientIdsKey, ijpSignatureFlagsRefreshKey]);

  useEffect(() => {
    let lastFocusRefreshAt = 0;
    function onFocus() {
      const now = Date.now();
      if (now - lastFocusRefreshAt < 60_000) return;
      lastFocusRefreshAt = now;
      setIjpSignatureFlagsRefreshKey((k) => k + 1);
    }
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    setDrawerClient((current) => {
      if (!current || !b) return current;
      return b.clients.find((c) => c.id === current.id) ?? current;
    });
  }, [b]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
      if (isActivityLogsNav(nav)) await reloadLogs();
    } catch (e) {
      setError(friendlyClientError(e));
    } finally {
      setBusy(false);
    }
  }

  function goToClients(opts: {
    esId?: string;
    counselorId?: string;
    supervisorId?: string;
    officeId?: string;
  }) {
    setClientFilterEs(opts.esId ?? "");
    setClientFilterCounselor(opts.counselorId ?? "");
    setClientFilterSupervisorId(opts.supervisorId ?? "");
    setClientFilterOffice(opts.officeId ?? "");
    setClientWhere("");
    setShowArchivedClients(false);
    setNav({ primary: "clients" });
  }

  return (
    <main className="px-6 py-10">
      <header className="max-w-6xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-green">{title}</p>
        <h1 className="mt-1 text-3xl font-semibold text-brand-black">{title}</h1>
        <p className="mt-2 max-w-3xl text-sm text-brand-black/75">{subtitle}</p>
      </header>

      {mode === "super_admin" ? (
        <SuperAdminIntegrationsStrip onNavigate={setNav} />
      ) : null}

      <PortalNav mode={mode} canManage={canManageOrg} nav={nav} onChange={setNav} />

      {error ? (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {!b ? (
        <p className="mt-6 text-sm text-brand-black/60">Loading…</p>
      ) : nav.primary === "offices" ? (
        isOfficesCounselorsNav(nav) && canManageOrg ? (
          <section className="mt-6 max-w-4xl space-y-6">
            {mode === "super_admin" || mode === "admin" ? (
              <CounselorMergePanel
                counselors={b.counselorStaff}
                busy={busy}
                preselectSourceId={mergeSourceId}
                onMerged={async () => {
                  setMergeSourceId(null);
                  await reload();
                }}
              />
            ) : null}
            <form
              className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const res = await fetch("/api/portal/counselors", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      full_name: newCounselorName,
                      email: newCounselorEmail,
                      office_ids: newCounselorOfficeIds,
                      silent_add: newCounselorSilentAdd,
                    }),
                  });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  setNewCounselorName("");
                  setNewCounselorEmail("");
                  setNewCounselorOfficeIds([]);
                  setNewCounselorSilentAdd(true);
                });
              }}
            >
              <h2 className="text-lg font-semibold text-brand-black">Add Counselor</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={newCounselorName}
                  onChange={(e) => setNewCounselorName(e.target.value)}
                  placeholder="Full name"
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  required
                />
                <input
                  type="email"
                  value={newCounselorEmail}
                  onChange={(e) => setNewCounselorEmail(e.target.value)}
                  placeholder="Email for view-only login (optional)"
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                />
              </div>
              {newCounselorEmail.trim() ? (
                <label className="flex items-start gap-2 text-sm text-brand-black/80">
                  <input
                    type="checkbox"
                    checked={newCounselorSilentAdd}
                    onChange={(e) => setNewCounselorSilentAdd(e.target.checked)}
                    disabled={busy}
                    className="mt-0.5"
                  />
                  <span>
                    Activate login without sending a welcome email — you can walk them through
                    sign-in and send a magic link later.
                  </span>
                </label>
              ) : null}
              <OfficeCheckboxGroup
                label="Offices"
                offices={b.offices}
                selected={newCounselorOfficeIds}
                disabled={busy}
                onChange={setNewCounselorOfficeIds}
              />
              <button
                type="submit"
                disabled={busy || newCounselorOfficeIds.length === 0}
                className="rounded-lg bg-brand-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Add counselor
              </button>
            </form>
            {isSuperAdminMode ? (
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-brand-black/75">
                <p>
                  Counselor sign-in is provisioned silently when referrals are submitted or when a
                  counselor requests a sign-in link. Revoke access per counselor below. Hidden
                  offices stay blocked.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  className="mt-3 rounded-lg border border-brand-green bg-white px-3 py-1.5 text-sm font-semibold text-brand-green hover:bg-brand-green/5 disabled:opacity-60"
                  onClick={() =>
                    void run(async () => {
                      if (
                        !confirm(
                          "Provision login for all eligible counselors now? No welcome email will be sent."
                        )
                      ) {
                        return;
                      }
                      const res = await fetch("/api/portal/counselors/backfill-logins", {
                        method: "POST",
                      });
                      const data = (await res.json()) as {
                        error?: string;
                        activated?: number;
                        reactivated?: number;
                        skipped?: number;
                      };
                      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                      alert(
                        `Done: ${data.activated ?? 0} new, ${data.reactivated ?? 0} reactivated, ${data.skipped ?? 0} skipped.`
                      );
                      await reload();
                    })
                  }
                >
                  Provision all eligible counselor logins
                </button>
              </div>
            ) : null}
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-neutral-50 text-brand-black/70">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Offices</th>
                    <th className="px-3 py-2">Clients</th>
                    <th className="px-3 py-2">Access</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {b.counselorStaff.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-8 text-center text-brand-black/60">
                        No counselors yet.
                      </td>
                    </tr>
                  ) : (
                    b.counselorStaff.map((c) => (
                      <CounselorStaffListItem
                        key={c.id}
                        counselor={c}
                        offices={b.offices}
                        busy={busy}
                        officeName={officeName}
                        onViewProfile={() =>
                          setStaffProfile({
                            title: "Counselor",
                            name: c.full_name,
                            email: c.email || c.contact_email,
                            role: "Counselor",
                            offices:
                              (c.office_ids.length
                                ? c.office_ids
                                : c.office_id
                                  ? [c.office_id]
                                  : []
                              )
                                .map((id) => officeName(id))
                                .join(", ") || "—",
                            active: c.is_active,
                          })
                        }
                        onViewClients={() => goToClients({ counselorId: c.id })}
                        onCombine={() => {
                          setMergeSourceId(c.id);
                          document.getElementById("combine-counselors")?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          });
                        }}
                        onSave={(payload) =>
                          run(async () => {
                            const res = await fetch("/api/portal/counselors", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ id: c.id, ...payload }),
                            });
                            const data = (await res.json()) as { error?: string };
                            if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                          })
                        }
                        onEnableLogin={() =>
                          run(async () => {
                            const res = await fetch("/api/portal/counselors", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                id: c.id,
                                full_name: c.full_name,
                                activate_from_contact_email: true,
                                silent_add: true,
                                office_ids:
                                  c.office_ids.length > 0
                                    ? c.office_ids
                                    : c.office_id
                                      ? [c.office_id]
                                      : [],
                              }),
                            });
                            const data = (await res.json()) as { error?: string };
                            if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                          })
                        }
                        onDelete={() =>
                          run(async () => {
                            if (c.client_count > 0) {
                              throw new Error(
                                `${c.full_name} still has ${c.client_count} assigned client(s). Reassign them first.`
                              );
                            }
                            if (
                              !confirm(
                                `Remove counselor “${c.full_name}”? Their login will be deactivated if one exists.`
                              )
                            ) {
                              return;
                            }
                            const res = await fetch(`/api/portal/counselors?id=${c.id}`, {
                              method: "DELETE",
                            });
                            const data = (await res.json()) as { error?: string };
                            if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                          })
                        }
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : isOfficesGvraSupervisorsNav(nav) && canManageOrg ? (
          <section className="mt-6 max-w-4xl space-y-6">
            <p className="text-sm text-brand-black/70">
              GVRA Supervisors oversee counselors by GVRA office. They see the same read-only
              counselor portal data for assigned offices only. These accounts are hidden from Joshua
              Tree team lists and the Team Directory.
            </p>
            <form
              className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const res = await fetch("/api/portal/gvra-supervisors", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      full_name: newGvraSupervisorName,
                      email: newGvraSupervisorEmail,
                      office_ids: newGvraSupervisorOfficeIds,
                      silent_add: newGvraSupervisorSilentAdd,
                    }),
                  });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  setNewGvraSupervisorName("");
                  setNewGvraSupervisorEmail("");
                  setNewGvraSupervisorOfficeIds([]);
                  setNewGvraSupervisorSilentAdd(true);
                });
              }}
            >
              <h2 className="text-lg font-semibold text-brand-black">Add GVRA Supervisor</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={newGvraSupervisorName}
                  onChange={(e) => setNewGvraSupervisorName(e.target.value)}
                  placeholder="Full name"
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  required
                />
                <input
                  type="email"
                  value={newGvraSupervisorEmail}
                  onChange={(e) => setNewGvraSupervisorEmail(e.target.value)}
                  placeholder="Email"
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <OfficeCheckboxGroup
                label="GVRA offices"
                offices={b.offices}
                selected={newGvraSupervisorOfficeIds}
                disabled={busy}
                onChange={setNewGvraSupervisorOfficeIds}
              />
              <label className="flex items-center gap-2 text-sm text-brand-black/75">
                <input
                  type="checkbox"
                  checked={newGvraSupervisorSilentAdd}
                  onChange={(e) => setNewGvraSupervisorSilentAdd(e.target.checked)}
                />
                Enable login without sending a welcome email
              </label>
              <button
                type="submit"
                disabled={busy || newGvraSupervisorOfficeIds.length === 0}
                className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Add GVRA Supervisor
              </button>
            </form>
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-neutral-50 text-brand-black/70">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Offices</th>
                    <th className="px-3 py-2">Counselors</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {b.gvraSupervisorStaff.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-8 text-center text-brand-black/60">
                        No GVRA Supervisors yet.
                      </td>
                    </tr>
                  ) : (
                    b.gvraSupervisorStaff.map((s) => (
                      <GvraSupervisorStaffListItem
                        key={s.id}
                        staff={s}
                        offices={b.offices}
                        busy={busy}
                        officeName={officeName}
                        onSave={(payload) =>
                          run(async () => {
                            const res = await fetch("/api/portal/gvra-supervisors", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ user_id: s.id, ...payload }),
                            });
                            const data = (await res.json()) as { error?: string };
                            if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                          })
                        }
                        onSendLoginEmail={
                          s.email
                            ? () =>
                                run(async () => {
                                  const res = await fetch("/api/portal/staff-users/send-login-email", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                      user_id: s.id,
                                      role: "gvra_supervisor",
                                    }),
                                  });
                                  const data = (await res.json()) as { error?: string };
                                  if (!res.ok) {
                                    throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                                  }
                                })
                            : undefined
                        }
                        onDelete={() =>
                          run(async () => {
                            if (
                              !confirm(
                                `Remove ${s.display_name} as a GVRA Supervisor? Their login will be deactivated.`
                              )
                            ) {
                              return;
                            }
                            const res = await fetch(
                              `/api/portal/gvra-supervisors?user_id=${s.id}`,
                              { method: "DELETE" }
                            );
                            const data = (await res.json()) as { error?: string };
                            if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                          })
                        }
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
        <section className="mt-6 max-w-3xl space-y-6">
          {mode === "super_admin" ? (
            <p className="text-sm text-brand-black/70">
              Hide offices you are not working with yet. Hidden offices stay in the directory but
              disappear from admin and supervisor pickers until you show them again.
            </p>
          ) : null}
          {canManageOrg ? (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const res = await fetch("/api/portal/offices", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      name: buildOfficeDisplayName(newOfficeName, newOfficeDistrictOrRegion),
                      state: newOfficeState,
                      city: newOfficeCity.trim() || undefined,
                    }),
                  });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  setNewOfficeName("");
                  setNewOfficeCity("");
                  setNewOfficeState("GA");
                  setNewOfficeDistrictOrRegion(defaultDistrictOrRegionForState("GA"));
                });
              }}
            >
              <input
                value={newOfficeName}
                onChange={(e) => setNewOfficeName(e.target.value)}
                placeholder="Office location name"
                className="min-w-[160px] flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                required
              />
              <select
                value={newOfficeState}
                onChange={(e) => setNewOfficeState(e.target.value)}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                aria-label="State"
              >
                <option value="GA">GA</option>
              </select>
              <OfficeDistrictRegionSelect
                state={newOfficeState}
                value={newOfficeDistrictOrRegion}
                onChange={setNewOfficeDistrictOrRegion}
                disabled={busy}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
              />
              <input
                value={newOfficeCity}
                onChange={(e) => setNewOfficeCity(e.target.value)}
                placeholder="City (optional)"
                className="min-w-[140px] rounded-lg border border-neutral-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Add office
              </button>
            </form>
          ) : null}
          {mode === "admin" || mode === "super_admin" ? (
            <OfficeDirectoryList
              offices={b.offices}
              renderOffice={(o) => (
                <OfficeListItem
                  key={o.id}
                  office={o}
                  canManage={canManageOrg}
                  canToggleVisibility={mode === "super_admin"}
                  busy={busy}
                  onSave={(payload) =>
                    run(async () => {
                      const res = await fetch("/api/portal/offices", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: o.id, ...payload }),
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                    })
                  }
                  onToggleHidden={(isHidden) =>
                    run(async () => {
                      const res = await fetch("/api/portal/offices", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: o.id, is_hidden: isHidden }),
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                    })
                  }
                  onDelete={() =>
                    run(async () => {
                      if (!confirm(`Delete office “${o.name}”?`)) return;
                      const res = await fetch(`/api/portal/offices?id=${o.id}`, {
                        method: "DELETE",
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                    })
                  }
                />
              )}
            />
          ) : (
            <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">
              {b.offices.map((o) => (
                <OfficeListItem
                  key={o.id}
                  office={o}
                  canManage={canManageOrg}
                  canToggleVisibility={false}
                  busy={busy}
                  onSave={(payload) =>
                    run(async () => {
                      const res = await fetch("/api/portal/offices", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: o.id, ...payload }),
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                    })
                  }
                  onToggleHidden={(isHidden) =>
                    run(async () => {
                      const res = await fetch("/api/portal/offices", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: o.id, is_hidden: isHidden }),
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                    })
                  }
                  onDelete={() =>
                    run(async () => {
                      if (!confirm(`Delete office “${o.name}”?`)) return;
                      const res = await fetch(`/api/portal/offices?id=${o.id}`, {
                        method: "DELETE",
                      });
                      const data = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                    })
                  }
                />
              ))}
            </ul>
          )}
        </section>
        )
      ) : nav.primary === "clients" ? (
        <section className="mt-6 max-w-6xl space-y-4">
          {mode === "supervisor" ? <SupervisorWeekPack /> : null}
          {mode === "supervisor" ? (
            <div className="mt-6">
              <SupervisorTeamHoursPanel />
            </div>
          ) : null}
          {canManageOrg ? (
            <PortalSetupChecklist bootstrap={b} canManage={canManageOrg} onNavigate={setNav} />
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-brand-black/70">
              {canManageOrg
                ? "Search clients, add new ones, or import from CSV. Click a client to update their details."
                : "Clients in your assigned offices or supervised Employment Specialist caseloads. Click Manage to update details, profile & goals, or Natural Support."}
            </p>
            {canEditClients ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setAddClientOpen(true)}
                className="rounded-lg bg-brand-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Add client
              </button>
            ) : null}
          </div>
          {canManageOrg ? (
            <ClientImportPanel disabled={busy} onComplete={() => void reload()} />
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <input
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Search name or email…"
              className="min-w-[180px] rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
            <div
              className="inline-flex rounded-lg border border-neutral-200 bg-white p-0.5 text-sm"
              role="group"
              aria-label="Legacy caseload filter"
            >
              {(
                [
                  { id: "all", label: "All" },
                  { id: "billable", label: "Billable" },
                  { id: "legacy", label: "Legacy" },
                ] as const
              ).map((opt) => {
                const active = clientLegacyFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setClientLegacyFilter(opt.id)}
                    className={`rounded-md px-3 py-1.5 font-medium ${
                      active
                        ? "bg-brand-green text-white"
                        : "text-brand-black/70 hover:bg-neutral-50"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <select
              value={clientFilterOffice}
              onChange={(e) => setClientFilterOffice(e.target.value)}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">All offices</option>
              {b.offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <select
              value={clientFilterEs}
              onChange={(e) => setClientFilterEs(e.target.value)}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">All Employment Specialists</option>
              {b.caseloadAssignees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.display_name}
                </option>
              ))}
            </select>
            <select
              value={clientFilterCounselor}
              onChange={(e) => setClientFilterCounselor(e.target.value)}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">All counselors</option>
              {b.counselors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
            <select
              value={clientWhere}
              onChange={(e) => {
                const next = e.target.value as "" | ClientPipelineWhere;
                setClientWhere(next);
                if (next === "closed") setShowArchivedClients(true);
                if (next && next !== "closed") setShowArchivedClients(false);
              }}
              aria-label="Where they are"
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">Where they are</option>
              {(Object.keys(CLIENT_PIPELINE_WHERE_LABELS) as ClientPipelineWhere[]).map((key) => (
                <option key={key} value={key}>
                  {CLIENT_PIPELINE_WHERE_LABELS[key]}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-2 text-sm text-brand-black/80">
              <input
                type="checkbox"
                checked={showArchivedClients}
                onChange={(e) => {
                  setShowArchivedClients(e.target.checked);
                  if (e.target.checked) setClientWhere("closed");
                  else if (clientWhere === "closed") setClientWhere("");
                }}
                className="size-4 rounded border-neutral-300 text-brand-green focus:ring-brand-green"
              />
              Closed
            </label>
          </div>
          <ClientListPaginationControls
            pageSize={clientPageSize}
            onPageSizeChange={setClientPageSize}
            page={clientPage}
            totalPages={clientTotalPages}
            totalCount={clientTotalCount}
            onPageChange={setClientPage}
          />
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-neutral-50 text-brand-black/70">
                <tr>
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Office</th>
                  <th className="px-3 py-2">Counselor</th>
                  <th className="px-3 py-2">Employment Specialist</th>
                  <th className="px-3 py-2">Service</th>
                  <th className="px-3 py-2">Current stage</th>
                  <th className="px-3 py-2">Where</th>
                  <th className="px-3 py-2"> </th>
                </tr>
              </thead>
              <tbody>
                {filteredClients.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-8 text-center text-brand-black/60">
                      {b.clients.length === 0 && canManageOrg
                        ? "No clients yet. Add one above or use CSV import for bulk onboarding."
                        : "No clients match your filters."}
                    </td>
                  </tr>
                ) : (
                  pagedClients.map((c) => (
                    <ClientListRow
                      key={c.id}
                      client={c}
                      busy={busy}
                      officeName={officeName}
                      esLabel={esLabel}
                      onManage={() => setDrawerClient(c)}
                      ijpSignatureMonthLabel={ijpSignatureFlags[c.id] ?? null}
                      authorizationWarning={authorizationWarningFlags[c.id] ?? null}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
          <ClientListPaginationControls
            pageSize={clientPageSize}
            onPageSizeChange={setClientPageSize}
            page={clientPage}
            totalPages={clientTotalPages}
            totalCount={clientTotalCount}
            onPageChange={setClientPage}
          />
          {canEditClients ? (
            <AddClientModal
              open={addClientOpen}
              onClose={() => setAddClientOpen(false)}
              serviceCatalog={b.serviceCatalog}
              serviceSelectOptions={portalServiceSelectOptions(b)}
              offices={b.offices.map((o) => ({
                id: o.id,
                name: o.name,
                state: o.state ?? null,
              }))}
              counselors={portalCounselors}
              createEndpoint="/api/portal/clients"
              esUsers={b.caseloadAssignees.map((e) => ({
                id: e.id,
                label: e.display_name,
              }))}
              onCreated={() => void run(async () => {})}
            />
          ) : null}
        </section>
      ) : isTeamEsNav(nav) ? (
        <section className="mt-6 max-w-4xl space-y-6">
          {canManageOrg ? (
            <form
              className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const res = await fetch("/api/portal/es-users", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      full_name: newEsName,
                      email: newEsEmail,
                      office_ids: newEsOfficeIds,
                      silent_add: newEsSilentAdd,
                      role: newEsRole,
                    }),
                  });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  setNewEsName("");
                  setNewEsEmail("");
                  setNewEsOfficeIds([]);
                  setNewEsSilentAdd(false);
                  setNewEsRole("es");
                });
              }}
            >
              <h2 className="text-lg font-semibold text-brand-black">Add Field Specialist</h2>
              <p className="text-sm text-brand-black/70">
                Add an Employment Specialist or Transition Specialist. By default we email new users
                a login link. Use silent add while staging the rollout — they stay inactive until
                you activate them and send a login email.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={newEsName}
                  onChange={(e) => setNewEsName(e.target.value)}
                  placeholder="Full name"
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  required
                />
                <input
                  type="email"
                  value={newEsEmail}
                  onChange={(e) => setNewEsEmail(e.target.value)}
                  placeholder="Email"
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <label className="block text-sm">
                <span className="font-medium text-brand-black">Position</span>
                <select
                  value={newEsRole}
                  onChange={(e) =>
                    setNewEsRole(e.target.value as "es" | "transition_specialist")
                  }
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm sm:max-w-xs"
                  disabled={busy}
                >
                  <option value="es">Employment Specialist</option>
                  <option value="transition_specialist">Transition Specialist</option>
                </select>
              </label>
              <OfficeCheckboxGroup
                label="Offices"
                offices={b.offices}
                selected={newEsOfficeIds}
                disabled={busy}
                onChange={setNewEsOfficeIds}
              />
              <label className="flex items-start gap-2 text-sm text-brand-black/80">
                <input
                  type="checkbox"
                  checked={newEsSilentAdd}
                  disabled={busy}
                  onChange={(e) => setNewEsSilentAdd(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Add without sending email (creates login as <strong>Inactive</strong>)
                </span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-brand-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Add Field Specialist
              </button>
            </form>
          ) : (
            <p className="text-sm text-brand-black/70">
              Employment Specialists you supervise or share an office with. Use Activity logs to review
              their client work.
            </p>
          )}

          {isSuperAdminMode ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-brand-black/80">
              <input
                type="checkbox"
                checked={showRemovedEs}
                onChange={(e) => setShowRemovedEs(e.target.checked)}
                className="h-4 w-4 rounded border-neutral-300 text-brand-green focus:ring-brand-green"
              />
              Show removed Employment Specialists (restore or permanently delete)
            </label>
          ) : null}

          {canManageOrg ? (
            <div className="rounded-xl border border-neutral-200 bg-neutral-50/80 p-4 text-sm text-brand-black/80">
              <p className="font-medium text-brand-black">Orphaned client caseload</p>
              <p className="mt-1 text-brand-black/70">
                If clients were left unassigned when an Employment Specialist was removed, reassign
                them to each client&apos;s supervisor (when set). Clients already assigned to
                someone else are skipped.
              </p>
              <button
                type="button"
                disabled={busy}
                className="mt-3 rounded-lg border border-brand-green bg-white px-3 py-1.5 text-sm font-medium text-brand-green hover:bg-brand-green/5 disabled:opacity-60"
                onClick={() =>
                  void run(async () => {
                    if (
                      !confirm(
                        "Reassign unassigned active clients to their supervisor where possible?"
                      )
                    ) {
                      return;
                    }
                    const res = await fetch("/api/portal/repair-caseload", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({}),
                    });
                    const data = (await res.json()) as {
                      error?: string;
                      reassignedToSupervisor?: number;
                      leftUnassigned?: number;
                      alreadyReassigned?: number;
                    };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                    alert(
                      `Reassigned ${data.reassignedToSupervisor ?? 0} client(s) to supervisors. ${data.leftUnassigned ?? 0} still unassigned (no supervisor on file). ${data.alreadyReassigned ?? 0} already had an assignee.`
                    );
                  })
                }
              >
                Reassign orphaned clients to supervisors
              </button>
            </div>
          ) : null}

          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-neutral-50 text-brand-black/70">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Position</th>
                  <th className="px-3 py-2">Offices</th>
                  <th className="px-3 py-2">Clients</th>
                  <th className="px-3 py-2">Status</th>
                  {canManageOrg ? <th className="px-3 py-2">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {visibleEsStaff.length === 0 ? (
                  <tr>
                    <td colSpan={canManageOrg ? 6 : 5} className="px-3 py-8 text-center text-brand-black/60">
                      {showRemovedEs
                        ? "No Field Specialists match this view."
                        : "No Field Specialists in your scope."}
                    </td>
                  </tr>
                ) : canManageOrg ? (
                  visibleEsStaff.map((es) => {
                    const positionLabel =
                      es.role === "transition_specialist"
                        ? "Transition Specialist"
                        : "Employment Specialist";
                    return (
                    <EsStaffListItem
                      key={es.id}
                      staff={es}
                      offices={b.offices}
                      busy={busy}
                      officeName={officeName}
                      isSuperAdmin={isSuperAdminMode}
                      onViewProfile={() =>
                        setStaffProfile({
                          title: positionLabel,
                          name: es.display_name,
                          email: es.email || null,
                          role: positionLabel,
                          offices: es.office_ids.map((id) => officeName(id)).join(", ") || "—",
                          active: es.is_active,
                        })
                      }
                      onViewClients={() => goToClients({ esId: es.id })}
                      onSave={(payload) =>
                        run(async () => {
                          const res = await fetch("/api/portal/es-users", {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ user_id: es.id, ...payload }),
                          });
                          const data = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                        })
                      }
                      onSendLoginEmail={
                        es.email && es.is_active
                          ? () =>
                              run(async () => {
                                const res = await fetch("/api/portal/staff-users/send-login-email", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ user_id: es.id, role: es.role }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) {
                                  throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                                }
                              })
                          : undefined
                      }
                      onSetAsTransitionSpecialist={
                        isSuperAdminMode && es.role === "es"
                          ? () =>
                              run(async () => {
                                if (
                                  !confirm(
                                    `Set ${es.display_name} as Transition Specialist? Their login and client caseload will be kept. They will get Pre-ETS when that module is enabled for Transition Specialists.`
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch("/api/portal/staff-role", {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({
                                    user_id: es.id,
                                    role: "transition_specialist",
                                  }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                              })
                          : undefined
                      }
                      onSetAsEmploymentSpecialist={
                        isSuperAdminMode && es.role === "transition_specialist"
                          ? () =>
                              run(async () => {
                                if (
                                  !confirm(
                                    `Set ${es.display_name} as Employment Specialist? Their login and client caseload will be kept.`
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch("/api/portal/staff-role", {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ user_id: es.id, role: "es" }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                              })
                          : undefined
                      }
                      onSetAsTransitionInstructor={
                        isSuperAdminMode && es.role === "transition_specialist"
                          ? () =>
                              run(async () => {
                                const clientNote =
                                  es.client_count > 0
                                    ? ` Their ${es.client_count} vocational client(s) will leave this assignee (reassigned to supervisors when possible).`
                                    : "";
                                if (
                                  !confirm(
                                    `Move ${es.display_name} to Transition Instructor? They will only see Pre-ETS (no Vocational Clients).${clientNote}`
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch("/api/portal/staff-role", {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ user_id: es.id, role: "instructor" }),
                                });
                                const data = (await res.json()) as {
                                  error?: string;
                                  caseloadRelease?: {
                                    reassignedToSupervisor?: number;
                                    leftUnassigned?: number;
                                  };
                                };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                                const rel = data.caseloadRelease;
                                if (rel && (rel.reassignedToSupervisor || rel.leftUnassigned)) {
                                  alert(
                                    `Transition Instructor role saved. ${rel.reassignedToSupervisor ?? 0} client(s) moved to supervisors; ${rel.leftUnassigned ?? 0} left unassigned.`
                                  );
                                }
                              })
                          : undefined
                      }
                      onPromote={
                        isSuperAdminMode
                          ? () =>
                              run(async () => {
                                if (
                                  !confirm(
                                    `Promote ${es.display_name} to Regional Supervisor? Their login and client caseload will be kept.`
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch("/api/portal/staff-role", {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ user_id: es.id, role: "supervisor" }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                              })
                          : undefined
                      }
                      onRestore={
                        isSuperAdminMode
                          ? () =>
                              run(async () => {
                                if (
                                  !confirm(
                                    `Restore ${es.display_name} as an active Employment Specialist? Their clients were reassigned to supervisors when they were removed — reassign caseload as needed.`
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch("/api/portal/es-users", {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ user_id: es.id, is_active: true }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                              })
                          : undefined
                      }
                      onDelete={() =>
                        run(async () => {
                          const clientNote =
                            es.client_count > 0
                              ? ` Their ${es.client_count} assigned client(s) will move to the supervisor when one is linked, otherwise Unassigned.`
                              : "";
                          if (
                            !confirm(
                              `Remove ${es.display_name} as a Field Specialist?${clientNote} They will no longer appear in the app. A Super Admin can restore them later.`
                            )
                          ) {
                            return;
                          }
                          const res = await fetch(`/api/portal/es-users?user_id=${es.id}`, {
                            method: "DELETE",
                          });
                          const data = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                        })
                      }
                      onHardDelete={
                        isSuperAdminMode
                          ? () =>
                              run(async () => {
                                if (
                                  !confirm(
                                    `Permanently delete ${es.display_name}? This removes their login and cannot be undone. Prefer Restore if this was accidental.`
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch(
                                  `/api/portal/es-users?user_id=${es.id}&hard=1`,
                                  { method: "DELETE" }
                                );
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                              })
                          : undefined
                      }
                    />
                    );
                  })
                ) : (
                  visibleEsStaff.map((es) => {
                    const officeLabels =
                      es.office_ids.map((id) => officeName(id)).join(", ") || "—";
                    const positionLabel =
                      es.role === "transition_specialist"
                        ? "Transition Specialist"
                        : "Employment Specialist";
                    return (
                      <tr key={es.id} className="border-t border-neutral-100">
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            className="font-medium text-brand-green hover:underline"
                            onClick={() =>
                              setStaffProfile({
                                title: positionLabel,
                                name: es.display_name,
                                email: es.email || null,
                                role: positionLabel,
                                offices: officeLabels,
                                active: es.is_active,
                              })
                            }
                          >
                            {es.display_name}
                          </button>
                          {es.email && es.display_name !== es.email ? (
                            <p className="text-xs text-brand-black/60">{es.email}</p>
                          ) : null}
                        </td>
                        <td className="px-3 py-3">{positionLabel}</td>
                        <td className="px-3 py-3">{officeLabels}</td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            className="font-medium text-brand-green hover:underline"
                            onClick={() => goToClients({ esId: es.id })}
                          >
                            {es.client_count}
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              es.is_active
                                ? "bg-brand-green/10 text-brand-green"
                                : "bg-neutral-200 text-brand-black/60"
                            }`}
                          >
                          {es.is_active ? "Active" : es.is_removed ? "Removed" : "Inactive"}
                        </span>
                      </td>
                    </tr>
                  );
                  })
                )}
              </tbody>
            </table>
          </div>

          {isSuperAdminMode ? (
            <div className="mt-8 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <div className="border-b border-neutral-100 px-4 py-3">
                <h3 className="text-sm font-semibold text-brand-black">Transition Instructors</h3>
                <p className="mt-1 text-xs text-brand-black/65">
                  Pre-ETS only — no vocational client caseload. Move someone here from Transition
                  Specialist using Edit → Set as Transition Instructor on that row.
                </p>
              </div>
              <table className="min-w-full text-left text-sm">
                <thead className="bg-neutral-50 text-brand-black/70">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Position</th>
                    <th className="px-3 py-2">Offices</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {b.instructorStaff.filter((i) => !i.is_removed).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-brand-black/60">
                        No Transition Instructors yet.
                      </td>
                    </tr>
                  ) : (
                    b.instructorStaff
                      .filter((i) => !i.is_removed)
                      .map((inst) => {
                        const officeLabels =
                          inst.office_ids.map((id) => officeName(id)).join(", ") || "—";
                        return (
                          <tr key={inst.id} className="border-t border-neutral-100">
                            <td className="px-3 py-3">
                              <p className="font-medium text-brand-black">{inst.display_name}</p>
                              {inst.email && inst.display_name !== inst.email ? (
                                <p className="text-xs text-brand-black/60">{inst.email}</p>
                              ) : null}
                            </td>
                            <td className="px-3 py-3">Transition Instructor</td>
                            <td className="px-3 py-3">{officeLabels}</td>
                            <td className="px-3 py-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                  inst.is_active
                                    ? "bg-brand-green/10 text-brand-green"
                                    : "bg-neutral-200 text-brand-black/60"
                                }`}
                              >
                                {inst.is_active ? "Active" : "Inactive"}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <button
                                type="button"
                                disabled={busy}
                                className="font-medium text-brand-green hover:underline disabled:opacity-60"
                                onClick={() =>
                                  void run(async () => {
                                    if (
                                      !confirm(
                                        `Set ${inst.display_name} as Transition Specialist again? They will regain vocational caseload access (assign clients as needed).`
                                      )
                                    ) {
                                      return;
                                    }
                                    const res = await fetch("/api/portal/staff-role", {
                                      method: "PATCH",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({
                                        user_id: inst.id,
                                        role: "transition_specialist",
                                      }),
                                    });
                                    const data = (await res.json()) as { error?: string };
                                    if (!res.ok) {
                                      throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                                    }
                                  })
                                }
                              >
                                Set as Transition Specialist
                              </button>
                            </td>
                          </tr>
                        );
                      })
                  )}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : isTeamSupervisorsNav(nav) && canManageOrg ? (
        <section className="mt-6 max-w-4xl space-y-6">
          <p className="text-sm text-brand-black/70">
            Supervisors oversee Employment Specialists — not counselors. Link supervisors to Employment Specialist team members
            under Settings → Advanced connections, or when editing a team member.
          </p>
          <form
            className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const res = await fetch("/api/portal/supervisors", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      full_name: newSupervisorName,
                      email: newSupervisorEmail,
                      office_ids: newSupervisorOfficeIds,
                      silent_add: newSupervisorSilentAdd,
                    }),
                  });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  setNewSupervisorName("");
                  setNewSupervisorEmail("");
                  setNewSupervisorOfficeIds([]);
                  setNewSupervisorSilentAdd(false);
              });
            }}
          >
            <h2 className="text-lg font-semibold text-brand-black">Add Supervisor</h2>
            <p className="text-sm text-brand-black/70">
              Silent add keeps them inactive with no email until you are ready to onboard them.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                value={newSupervisorName}
                onChange={(e) => setNewSupervisorName(e.target.value)}
                placeholder="Full name"
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                required
              />
              <input
                type="email"
                value={newSupervisorEmail}
                onChange={(e) => setNewSupervisorEmail(e.target.value)}
                placeholder="Email"
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                required
              />
            </div>
            <OfficeCheckboxGroup
              label="Offices (optional scope for activity logs)"
              offices={b.offices}
              selected={newSupervisorOfficeIds}
              disabled={busy}
              onChange={setNewSupervisorOfficeIds}
            />
            <label className="flex items-start gap-2 text-sm text-brand-black/80">
              <input
                type="checkbox"
                checked={newSupervisorSilentAdd}
                disabled={busy}
                onChange={(e) => setNewSupervisorSilentAdd(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Add without sending email (creates login as <strong>Inactive</strong>)
              </span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-brand-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              Add supervisor
            </button>
          </form>
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-neutral-50 text-brand-black/70">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Offices</th>
                  <th className="px-3 py-2">Employment Specialist team members</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {b.supervisorStaff.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-brand-black/60">
                      No supervisors yet.
                    </td>
                  </tr>
                ) : (
                  b.supervisorStaff.map((s) => (
                    <SupervisorStaffListItem
                      key={s.id}
                      staff={s}
                      offices={b.offices}
                      busy={busy}
                      officeName={officeName}
                      onViewProfile={() =>
                        setStaffProfile({
                          title: "Supervisor",
                          name: s.display_name,
                          email: s.email || null,
                          role: "Supervisor",
                          offices: s.office_ids.map((id) => officeName(id)).join(", ") || "—",
                          active: s.is_active,
                        })
                      }
                      onViewClients={() => goToClients({ supervisorId: s.id })}
                      onSave={(payload) =>
                        run(async () => {
                          const res = await fetch("/api/portal/supervisors", {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ user_id: s.id, ...payload }),
                          });
                          const data = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                        })
                      }
                      onSendLoginEmail={
                        s.email
                          ? () =>
                              run(async () => {
                                const res = await fetch("/api/portal/staff-users/send-login-email", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ user_id: s.id, role: "supervisor" }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) {
                                  throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                                }
                              })
                          : undefined
                      }
                      onDemote={
                        isSuperAdminMode
                          ? () =>
                              run(async () => {
                                const teamNote =
                                  s.es_count > 0
                                    ? ` Their ${s.es_count} Employment Specialist link(s) will be cleared.`
                                    : "";
                                if (
                                  !confirm(
                                    `Demote ${s.display_name} to Employment Specialist? Their login and client caseload will be kept.${teamNote}`
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch("/api/portal/staff-role", {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ user_id: s.id, role: "es" }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                              })
                          : undefined
                      }
                      onDelete={() =>
                        run(async () => {
                          if (s.es_count > 0) {
                            throw new Error(
                              `${s.display_name} still supervises ${s.es_count} Employment Specialist team member(s). Remove those links first, or demote them to ES.`
                            );
                          }
                          if (
                            !confirm(
                              `Remove ${s.display_name} as a supervisor? Their login will remain but they will be deactivated.`
                            )
                          ) {
                            return;
                          }
                          const res = await fetch(`/api/portal/supervisors?user_id=${s.id}`, {
                            method: "DELETE",
                          });
                          const data = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                        })
                      }
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (nav.primary === "settings" && nav.settings === "advanced") ||
        nav.primary === "connections" ? (
        <section className="mt-6 max-w-5xl space-y-6">
          {canManageOrg ? (
            <div>
              <h2 className="text-lg font-semibold text-brand-black">Advanced Connections</h2>
              <p className="mt-1 text-sm text-brand-black/70">
                Most day-to-day assignments happen when you add or edit clients and team members.
                Use this section only when you need to adjust links in bulk.
              </p>
            </div>
          ) : (
            <p className="text-sm text-brand-black/70">
              Team member and client connections in your scope. You can reassign client caseloads for
              Employment Specialists you supervise. Contact an admin for other link changes.
            </p>
          )}
          <div className="grid gap-8 lg:grid-cols-2">
          {canManageOrg ? (
            <>
              <AssignmentCard
                title="Counselor Office Access"
                description="Which offices each counselor can view (read-only access to assigned clients)."
                busy={busy}
                onAdd={(counselorId, officeId) =>
                  run(async () => {
                    const res = await fetch("/api/portal/assignments", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "counselor_office",
                        counselor_id: counselorId,
                        office_id: officeId,
                      }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                links={b.counselorOfficeLinks}
                leftOptions={b.counselors.map((c) => ({
                  id: c.id,
                  label: personDisplayName({ full_name: c.full_name, id: c.id }),
                }))}
                rightOptions={b.offices.map((o) => ({ id: o.id, label: o.name }))}
                onRemove={(id) =>
                  run(async () => {
                    const res = await fetch(
                      `/api/portal/assignments?type=counselor_office&id=${id}`,
                      { method: "DELETE" }
                    );
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                labelLink={(l) => {
                  return `${counselorLabel(l.counselor_id)} · ${officeName(l.office_id)}`;
                }}
              />
              <AssignmentCard
                title="Employment Specialist Office Coverage"
                description="Offices each Employment Specialist can work from."
                busy={busy}
                onAdd={(userId, officeId) =>
                  run(async () => {
                    const res = await fetch("/api/portal/assignments", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "staff_office",
                        user_id: userId,
                        office_id: officeId,
                      }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                links={b.staffOfficeLinks}
                leftOptions={b.esUsers.map((e) => ({
                  id: e.id,
                  label: e.display_name,
                }))}
                rightOptions={b.offices.map((o) => ({ id: o.id, label: o.name }))}
                onRemove={(id) =>
                  run(async () => {
                    const res = await fetch(`/api/portal/assignments?type=staff_office&id=${id}`, {
                      method: "DELETE",
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                labelLink={(l) => {
                  return `${staffLabel(l.user_id)} · ${officeName(l.office_id)}`;
                }}
              />
              <AssignmentCard
                title="Supervisor to Employment Specialist Link"
                description="Employment Specialists (ES only). Ryan Herrington (Admin) is linked to all ES org-wide; regional supervisors do not inherit ES by office."
                busy={busy}
                onAdd={(supervisorId, esId) =>
                  run(async () => {
                    const res = await fetch("/api/portal/assignments", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "supervisor_es",
                        supervisor_user_id: supervisorId,
                        es_user_id: esId,
                      }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                links={b.supervisorEsLinks.filter((l) => {
                  const specialist = b.esStaff.find((e) => e.id === l.es_user_id);
                  return specialist?.role === "es";
                })}
                leftOptions={b.supervisors.map((s) => ({
                  id: s.id,
                  label: s.display_name,
                }))}
                rightOptions={b.esStaff
                  .filter((e) => e.role === "es" && e.is_active && !e.is_removed)
                  .map((e) => ({
                    id: e.id,
                    label: e.display_name,
                  }))}
                onRemove={(id) =>
                  run(async () => {
                    const res = await fetch(`/api/portal/assignments?type=supervisor_es&id=${id}`, {
                      method: "DELETE",
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                labelLink={(l) => {
                  return `${staffLabel(l.supervisor_user_id)} → ${staffLabel(l.es_user_id)}`;
                }}
              />
              <AssignmentCard
                title="Regional supervisor to Transition Specialist"
                description="Transition Specialists (caseload + Pre-ETS) report to regional supervisors or admins (e.g. Ryan Herrington). ES org-wide links use the card above."
                busy={busy}
                onAdd={(supervisorId, tsId) =>
                  run(async () => {
                    const res = await fetch("/api/portal/assignments", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "supervisor_es",
                        supervisor_user_id: supervisorId,
                        es_user_id: tsId,
                      }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                links={b.supervisorEsLinks.filter((l) => {
                  const specialist = b.esStaff.find((e) => e.id === l.es_user_id);
                  return specialist?.role === "transition_specialist";
                })}
                leftOptions={b.supervisors.map((s) => ({
                  id: s.id,
                  label: s.display_name,
                }))}
                rightOptions={b.esStaff
                  .filter(
                    (e) =>
                      e.role === "transition_specialist" && e.is_active && !e.is_removed
                  )
                  .map((e) => ({
                    id: e.id,
                    label: e.display_name,
                  }))}
                onRemove={(id) =>
                  run(async () => {
                    const res = await fetch(`/api/portal/assignments?type=supervisor_es&id=${id}`, {
                      method: "DELETE",
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                labelLink={(l) => {
                  return `${staffLabel(l.supervisor_user_id)} → ${staffLabel(l.es_user_id)}`;
                }}
              />
              <AssignmentCard
                title="Regional supervisor to Transition Instructor"
                description="Transition Instructors (Pre-ETS teaching only, no client caseload) report to regional supervisors. Shared offices also apply for oversight."
                busy={busy}
                onAdd={(supervisorId, instructorId) =>
                  run(async () => {
                    const res = await fetch("/api/portal/assignments", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "supervisor_es",
                        supervisor_user_id: supervisorId,
                        es_user_id: instructorId,
                      }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                links={b.supervisorEsLinks.filter((l) =>
                  b.instructorStaff.some((i) => i.id === l.es_user_id)
                )}
                leftOptions={b.supervisorStaff
                  .filter((s) => s.is_active)
                  .map((s) => ({
                    id: s.id,
                    label: s.display_name,
                  }))}
                rightOptions={b.instructorStaff
                  .filter((i) => i.is_active && !i.is_removed)
                  .map((i) => ({
                    id: i.id,
                    label: i.display_name,
                  }))}
                onRemove={(id) =>
                  run(async () => {
                    const res = await fetch(`/api/portal/assignments?type=supervisor_es&id=${id}`, {
                      method: "DELETE",
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                labelLink={(l) => {
                  return `${staffLabel(l.supervisor_user_id)} → ${staffLabel(l.es_user_id)}`;
                }}
              />
              <AssignmentCard
                title="Client Caseload"
                description="Which Employment Specialist owns each client's caseload."
                busy={busy}
                onAdd={(esId, clientId) =>
                  run(async () => {
                    const alreadyAssigned = b.esClientLinks.some((l) => l.client_id === clientId);
                    if (
                      alreadyAssigned &&
                      !confirm(
                        "This client already has a specialist assigned. Replace the current assignment? Co-assigned specialists will be cleared."
                      )
                    ) {
                      return;
                    }
                    const res = await fetch("/api/portal/assignments", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "es_client",
                        es_user_id: esId,
                        client_id: clientId,
                        confirmReplace: alreadyAssigned,
                      }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                links={b.esClientLinks}
                leftOptions={b.caseloadAssignees.map((e) => ({
                  id: e.id,
                  label: e.display_name,
                }))}
                rightOptions={b.clients.map((c) => ({
                  id: c.id,
                  label: clientDisplayName(c),
                }))}
                onRemove={(id) =>
                  run(async () => {
                    const res = await fetch(`/api/portal/assignments?type=es_client&id=${id}`, {
                      method: "DELETE",
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                labelLink={(l) => {
                  return `${staffLabel(l.es_user_id)} → ${clientLabel(l.client_id)}`;
                }}
              />
            </>
          ) : (
            <div className="max-w-3xl space-y-6 text-sm lg:col-span-2">
              <ReadOnlyLinkList
                title="Supervisor ↔ Employment Specialist"
                links={b.supervisorEsLinks.map((l) => ({
                  id: l.id,
                  label: `${staffLabel(l.supervisor_user_id)} → ${staffLabel(l.es_user_id)}`,
                }))}
                empty="No Employment Specialist team members linked to you yet."
              />
              <AssignmentCard
                title="Client Caseload"
                description="Reassign clients to Employment Specialists you supervise. Adding a link replaces the client's current Employment Specialist."
                busy={busy}
                onAdd={(esId, clientId) =>
                  run(async () => {
                    const alreadyAssigned = b.esClientLinks.some((l) => l.client_id === clientId);
                    if (
                      alreadyAssigned &&
                      !confirm(
                        "This client already has a specialist assigned. Replace the current assignment? Co-assigned specialists will be cleared."
                      )
                    ) {
                      return;
                    }
                    const res = await fetch("/api/portal/assignments", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "es_client",
                        es_user_id: esId,
                        client_id: clientId,
                        confirmReplace: alreadyAssigned,
                      }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                links={b.esClientLinks}
                leftOptions={b.caseloadAssignees
                  .filter((e) => e.role === "es" || e.role === "transition_specialist")
                  .map((e) => ({
                    id: e.id,
                    label: e.display_name,
                  }))}
                rightOptions={b.clients.map((c) => ({
                  id: c.id,
                  label: clientDisplayName(c),
                }))}
                onRemove={(id) =>
                  run(async () => {
                    const res = await fetch(`/api/portal/assignments?type=es_client&id=${id}`, {
                      method: "DELETE",
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  })
                }
                labelLink={(l) => {
                  return `${staffLabel(l.es_user_id)} → ${clientLabel(l.client_id)}`;
                }}
              />
              <ReadOnlyLinkList
                title="Employment Specialist ↔ Office"
                links={b.staffOfficeLinks.map((l) => ({
                  id: l.id,
                  label: `${staffLabel(l.user_id)} · ${officeName(l.office_id)}`,
                }))}
                empty="No Employment Specialist office links in your scope."
              />
            </div>
          )}
          </div>
        </section>
      ) : isActivityLogsNav(nav) ? (
        <section className="mt-6 w-full max-w-none space-y-4">
          <div className="flex flex-wrap gap-3">
            <select
              value={filterOffice}
              onChange={(e) => setFilterOffice(e.target.value)}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">All offices</option>
              {b.offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <select
              value={filterEs}
              onChange={(e) => setFilterEs(e.target.value)}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">All Employment Specialists</option>
              {b.caseloadAssignees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.display_name}
                </option>
              ))}
            </select>
            <select
              value={filterClient}
              onChange={(e) => setFilterClient(e.target.value)}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">All clients</option>
              {b.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {clientDisplayName(c)}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={() => void reloadLogs()}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium"
            >
              Apply filters
            </button>
            <a
              href={`/api/portal/logs?format=csv&es=${filterEs}&client=${filterClient}&office=${filterOffice}`}
              className="rounded-lg bg-brand-gold px-4 py-2 text-sm font-semibold text-white"
            >
              Export CSV
            </a>
          </div>
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-neutral-50 text-brand-black/70">
                <tr>
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Office</th>
                  <th className="px-3 py-2">Summary</th>
                  <th className="min-w-[14rem] max-w-sm px-3 py-2">Details</th>
                  <th className="sticky right-0 z-20 border-l border-neutral-200 bg-neutral-50 px-3 py-2 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.12)]">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-brand-black/60">
                      No activity for these filters.
                    </td>
                  </tr>
                ) : (
                  logs.map((row) => {
                    const stageTitle = row.summary.replace(/^Stage\s*·\s*/i, "").trim();
                    const canRestoreStage =
                      row.kind === "stage" &&
                      isTerminalStageTitle(stageTitle) &&
                      (canEditLogs ||
                        mode === "admin" ||
                        mode === "super_admin" ||
                        (mode === "supervisor" && showArchivedClients));
                    return (
                    <tr key={`${row.kind}-${row.id}`} className="border-t border-neutral-100">
                      <td className="whitespace-nowrap px-3 py-2">
                        {formatPortalDateTime(row.created_at)}
                      </td>
                      <td className="px-3 py-2 capitalize">{row.kind}</td>
                      <td className="px-3 py-2">
                        {row.client_name ??
                          clientDisplayName({
                            contact_email: row.client_email,
                            id: row.client_id,
                          })}
                      </td>
                      <td className="px-3 py-2">{officeName(row.office_id)}</td>
                      <td className="px-3 py-2">{row.summary}</td>
                      <td className="max-w-sm px-3 py-2 text-brand-black/80">
                        {(() => {
                          const detail = activityLogDetailText(row);
                          return detail ? (
                            <span className="whitespace-pre-wrap break-words text-xs leading-relaxed">
                              {detail}
                            </span>
                          ) : (
                            <span className="text-brand-black/40">—</span>
                          );
                        })()}
                      </td>
                      <td className="sticky right-0 z-10 border-l border-neutral-200 bg-white px-3 py-2 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.12)]">
                        {row.kind === "contact" && (canEditLogs || canDeleteContactLogs) ? (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            {canEditLogs ? (
                              <button
                                type="button"
                                className="text-brand-green hover:underline"
                                disabled={busy}
                                onClick={() =>
                                  setContactLogTimeEdit({
                                    id: row.id,
                                    clientLabel:
                                      row.client_name ??
                                      clientDisplayName({
                                        contact_email: row.client_email,
                                        id: row.client_id,
                                      }),
                                  })
                                }
                              >
                                Edit time
                              </button>
                            ) : null}
                            {canDeleteContactLogs ? (
                              <button
                                type="button"
                                className="text-red-700 hover:underline"
                                disabled={busy}
                                onClick={() =>
                                  void run(async () => {
                                    if (
                                      !confirm(
                                        "Delete this contact log? Linked service time for this entry will also be removed. This is recorded in the change log."
                                      )
                                    ) {
                                      return;
                                    }
                                    const res = await fetch(`/api/portal/logs?id=${row.id}`, {
                                      method: "DELETE",
                                    });
                                    const data = (await res.json()) as { error?: string };
                                    if (!res.ok) {
                                      throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                                    }
                                    await reloadLogs();
                                  })
                                }
                              >
                                Delete
                              </button>
                            ) : null}
                          </div>
                        ) : canRestoreStage ? (
                          <button
                            type="button"
                            className="text-brand-green hover:underline"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                if (
                                  !confirm(
                                    "Restore this client to an active stage? They will return to caseload views."
                                  )
                                ) {
                                  return;
                                }
                                const res = await fetch("/api/portal/clients/restore", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ clientId: row.client_id }),
                                });
                                const data = (await res.json()) as { error?: string };
                                if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                                await reload();
                              })
                            }
                          >
                            Restore client
                          </button>
                        ) : (
                          <span className="text-brand-black/40">—</span>
                        )}
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-brand-black/60">
            Closed or Dismissed stage events can be restored here
            {mode === "supervisor" ? " when View archived is on" : ""}. Super admins can correct
            linked service time on contact logs. Super Admin, admins, and supervisors can delete
            contact logs.
          </p>
        </section>
      ) : nav.primary === "reports" && nav.reports === "messages" && canManageOrg ? (
        <AdminMessageAuditPanel
          clients={b.clients}
          isSuperAdmin={config?.role === "super_admin"}
        />
      ) : nav.primary === "settings" && nav.settings === "errors" && mode === "super_admin" ? (
        <ErrorLogPanel />
      ) : nav.primary === "settings" && nav.settings === "pto" && canManageOrg ? (
        <div className="mt-6">
          <PtoSettingsPanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "wrt" && canManageOrg ? (
        <div className="mt-6 space-y-4">
          <WrtCurriculumPanel />
          <a
            href="/dashboard/wrt"
            className="inline-flex rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-brand-black hover:bg-amber-100"
          >
            Open WRT Facilitation Preview
          </a>
        </div>
      ) : nav.primary === "settings" && nav.settings === "payroll" && mode === "super_admin" ? (
        <div className="mt-6">
          <PayrollSettingsPanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "demos" && mode === "super_admin" ? (
        <div className="mt-6">
          <DemoTrainingWorkspace />
        </div>
      ) : nav.primary === "settings" && nav.settings === "referrals" && mode === "super_admin" ? (
        <div className="mt-6">
          <ReferralTrainingPhasePanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "pre_ets" && mode === "super_admin" ? (
        <div className="mt-6">
          <PreEtsSettingsPanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "ijp_billing" && mode === "super_admin" ? (
        <div className="mt-6">
          <IjpBillingSettingsPanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "kra_billable" && mode === "super_admin" ? (
        <div className="mt-6">
          <KraBillableSettingsPanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "features" && mode === "super_admin" ? (
        <div className="mt-6">
          <FeatureTogglesPanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "services" && mode === "super_admin" ? (
        <div className="mt-6">
          <ServiceOfferingsPanel />
        </div>
      ) : nav.primary === "settings" && nav.settings === "emails" && mode === "super_admin" ? (
        <div className="mt-6">
          <EmailTemplatesPanel />
        </div>
      ) : nav.primary === "settings" && (nav.settings ?? "users") === "users" && canManageOrg ? (
        <section className="mt-6 max-w-3xl space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-brand-black">Administrators &amp; Org Roles</h2>
            <p className="mt-1 text-sm text-brand-black/70">
              Admin, Super Admin, Operations Specialist, Accounts Specialist, and legacy Hospitality
              / HR roles. Admins and Operations Specialists handle people-ops (PTO settings,
              Operations Dashboard). Protected accounts cannot be edited or removed.
              Soft-removed accounts stay in the database and are hidden unless you show them below.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-brand-black/80">
            <input
              type="checkbox"
              checked={showRemovedAdmins}
              onChange={(e) => setShowRemovedAdmins(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300 text-brand-green focus:ring-brand-green"
            />
            Show removed or inactive org-role accounts (restore by setting Active)
          </label>
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-neutral-50 text-brand-black/70">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Role</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleAdmins.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-8 text-center text-brand-black/60">
                      {showRemovedAdmins
                        ? "No removed or inactive org-role accounts."
                        : "No administrators or org-role accounts found."}
                    </td>
                  </tr>
                ) : (
                  visibleAdmins.map((a) => (
                    <AdminUserListItem
                      key={a.id}
                      admin={a}
                      busy={busy}
                      canEdit={
                        !a.is_protected &&
                        (canAssignAdmins ||
                          a.role === "admin" ||
                          a.role === "accountant" ||
                          a.role === "hr" ||
                          a.role === "hospitality_specialist" ||
                          a.role === "operations_specialist")
                      }
                      canRemove={
                        canAssignAdmins &&
                        !a.is_protected &&
                        a.role !== "super_admin"
                      }
                      onSave={(payload) =>
                        run(async () => {
                          const res = await fetch("/api/portal/users", {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ user_id: a.id, ...payload }),
                          });
                          const data = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                        })
                      }
                      onRemove={() =>
                        run(async () => {
                          if (
                            !confirm(
                              `Remove ${a.display_name}? They will be inactive and no longer appear in day-to-day pickers. A Super Admin can restore them by setting Active again.`
                            )
                          ) {
                            return;
                          }
                          const res = await fetch(`/api/portal/users?user_id=${a.id}`, {
                            method: "DELETE",
                          });
                          const data = (await res.json()) as { error?: string };
                          if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                        })
                      }
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
          {canAssignAdmins ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const res = await fetch("/api/portal/users", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      email: adminEmail,
                      role: assignRole || "admin",
                    }),
                  });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
                  setAdminEmail("");
                });
              }}
            >
              <h2 className="text-lg font-semibold text-brand-black">Assign Staff Role by Email</h2>
              <p className="text-sm text-brand-black/70">
                Invites the user if they do not exist yet, then sets their Wayfinder Pro role. Only
                Super Admin can assign Admin, Super Admin, or Operations Specialist.
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="colleague@thejoshuatree.org"
                  className="min-w-[240px] flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  required
                />
                <select
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value)}
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                >
                  <option value="admin">Admin</option>
                  <option value="es">Employment Specialist</option>
                  <option value="transition_specialist">Transition Specialist</option>
                  <option value="supervisor">Regional Supervisor</option>
                  <option value="transition_director">Director of Transition Services</option>
                  <option value="vocational_director">
                    Director of Development &amp; Vocational Services
                  </option>
                  <option value="counselor">Counselor</option>
                  <option value="accountant">Accounts Specialist</option>
                  <option value="operations_specialist">Operations Specialist</option>
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  Assign role
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-brand-black/60">
              Only Super Admin can invite and assign staff roles (including Admin). You can edit
              non-protected name and active status above — you cannot grant Admin or Super Admin.
            </p>
          )}
        </section>
      ) : null}

      {b && drawerClient ? (
        <ClientDetailDrawer
          open={drawerClient !== null}
          client={drawerClient}
          offices={b.offices}
          esUsers={(() => {
            const byId = new Map(b.caseloadAssignees.map((e) => [e.id, e]));
            for (const id of drawerClient.es_user_ids) {
              if (byId.has(id)) continue;
              const name = b.staffNameById[id] ?? id;
              byId.set(id, {
                id,
                email: "",
                full_name: null,
                display_name: name,
                office_ids: [],
                role: "es",
                is_active: false,
              });
            }
            return [...byId.values()];
          })()}
          counselors={portalCounselors}
          serviceCatalog={b.serviceCatalog}
          serviceSelectOptions={portalServiceSelectOptions(b)}
          serviceMilestones={b.serviceMilestones}
          busy={busy}
          allowDelete={canDeleteClients}
          allowEsEmail={mode === "supervisor"}
          caseworkHref={
            mode === "supervisor" || canManageOrg
              ? `/dashboard/clients/${drawerClient.id}`
              : null
          }
          onClose={() => setDrawerClient(null)}
          onSave={(payload) =>
            run(async () => {
              const res = await fetch("/api/portal/clients", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: drawerClient.id, ...payload }),
              });
              const data = (await res.json()) as { error?: string };
              if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
            })
          }
          onDelete={async () => {
            const label = clientDisplayName(drawerClient);
            if (
              !confirm(
                `Delete client “${label}”? This removes their client record but not their login account.`
              )
            ) {
              return;
            }
            await run(async () => {
              const res = await fetch(`/api/portal/clients?id=${drawerClient.id}`, {
                method: "DELETE",
              });
              const data = (await res.json()) as { error?: string };
              if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
              setDrawerClient(null);
            });
          }}
          onOpenProfile={() => {
            setProfileModalClient({
              id: drawerClient.id,
              label: clientDisplayName(drawerClient),
            });
          }}
          onOpenSupport={() => {
            setSupportModalClient({
              id: drawerClient.id,
              label: clientDisplayName(drawerClient),
            });
          }}
        />
      ) : null}

      {contactLogTimeEdit ? (
        <AdminContactLogTimeEditModal
          contactLogId={contactLogTimeEdit.id}
          clientLabel={contactLogTimeEdit.clientLabel}
          onClose={() => setContactLogTimeEdit(null)}
          onSaved={() => reloadLogs()}
        />
      ) : null}

      <NaturalSupportModal
        open={supportModalClient !== null}
        clientId={supportModalClient?.id ?? null}
        clientLabel={supportModalClient?.label ?? null}
        onClose={() => setSupportModalClient(null)}
      />
      <ClientProfileModal
        open={profileModalClient !== null}
        clientId={profileModalClient?.id ?? ""}
        clientLabel={profileModalClient?.label ?? ""}
        onClose={() => {
          setProfileModalClient(null);
          // Refresh list badges after signature capture in the profile modal.
          setIjpSignatureFlagsRefreshKey((k) => k + 1);
        }}
      />
      {staffProfile ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-green">
              {staffProfile.title}
            </p>
            <h2 className="mt-1 text-lg font-semibold text-brand-black">{staffProfile.name}</h2>
            <dl className="mt-4 space-y-2 text-sm">
              <div>
                <dt className="text-brand-black/55">Email</dt>
                <dd className="text-brand-black">{staffProfile.email || "—"}</dd>
              </div>
              <div>
                <dt className="text-brand-black/55">Role</dt>
                <dd className="text-brand-black">{staffProfile.role}</dd>
              </div>
              <div>
                <dt className="text-brand-black/55">Offices</dt>
                <dd className="text-brand-black">{staffProfile.offices}</dd>
              </div>
              <div>
                <dt className="text-brand-black/55">Status</dt>
                <dd className="text-brand-black">{staffProfile.active ? "Active" : "Inactive"}</dd>
              </div>
            </dl>
            <button
              type="button"
              className="mt-5 rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white"
              onClick={() => setStaffProfile(null)}
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}

type LinkRow = { id: string; [key: string]: string };

type ClientRow = PortalBootstrap["clients"][number];

type EsStaffRow = PortalBootstrap["esStaff"][number];
type CounselorStaffRow = PortalBootstrap["counselorStaff"][number];
type SupervisorStaffRow = PortalBootstrap["supervisorStaff"][number];
type GvraSupervisorStaffRow = PortalBootstrap["gvraSupervisorStaff"][number];
type AdminUserRow = PortalBootstrap["admins"][number];

function ReadOnlyLinkList({
  title,
  links,
  empty,
}: {
  title: string;
  links: { id: string; label: string }[];
  empty: string;
}) {
  return (
    <div>
      <h3 className="font-semibold text-brand-black">{title}</h3>
      {links.length === 0 ? (
        <p className="mt-2 text-brand-black/60">{empty}</p>
      ) : (
        <ul className="mt-2 divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">
          {links.map((l) => (
            <li key={l.id} className="px-4 py-2.5 text-brand-black/80">
              {l.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AdminUserListItem({
  admin,
  busy,
  canEdit,
  canRemove,
  onSave,
  onRemove,
}: {
  admin: AdminUserRow;
  busy: boolean;
  canEdit: boolean;
  canRemove?: boolean;
  onSave: (payload: { full_name: string; is_active: boolean }) => Promise<void>;
  onRemove?: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(admin.full_name ?? admin.display_name);
  const [isActive, setIsActive] = useState(admin.is_active);

  useEffect(() => {
    setName(admin.full_name ?? admin.display_name);
    setIsActive(admin.is_active);
  }, [admin]);

  const roleLabel =
    admin.role === "super_admin"
      ? "Super Admin"
      : admin.role === "admin"
        ? "Admin"
        : admin.role === "accountant"
          ? "Accounts Specialist"
          : admin.role === "operations_specialist"
            ? "Operations Specialist"
            : admin.role === "hr" || admin.role === "hospitality_specialist"
              ? roleDisplayName(admin.role)
              : admin.role;

  if (editing && canEdit) {
    return (
      <>
        <tr className="border-t border-neutral-100 bg-neutral-50/80">
          <td className="px-3 py-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-w-[140px] rounded border border-neutral-300 px-2 py-1 text-sm"
              disabled={busy}
            />
            {admin.email ? (
              <p className="mt-1 text-xs text-brand-black/60">{admin.email}</p>
            ) : null}
          </td>
          <td className="px-3 py-3">{roleLabel}</td>
          <td className="px-3 py-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isActive}
                disabled={busy}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Active
            </label>
          </td>
          <td className="px-3 py-3 text-sm text-brand-black/55">Editing…</td>
        </tr>
        <tr className="border-t border-neutral-100 bg-neutral-50/80">
          <td colSpan={4} className="px-3 pb-4 pt-1">
            <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3">
              <button
                type="button"
                disabled={busy || !name.trim()}
                className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
                onClick={() =>
                  void onSave({ full_name: name.trim(), is_active: isActive }).then(() =>
                    setEditing(false)
                  )
                }
              >
                Save
              </button>
              <button
                type="button"
                disabled={busy}
                className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-brand-black hover:bg-white disabled:opacity-60"
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
              {canRemove && onRemove && !admin.is_removed ? (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                  onClick={() => void onRemove()}
                >
                  Remove
                </button>
              ) : null}
            </div>
          </td>
        </tr>
      </>
    );
  }

  return (
    <tr className="border-t border-neutral-100">
      <td className="px-3 py-3">
        <p className="font-medium text-brand-black">{admin.display_name}</p>
        {admin.email && admin.display_name !== admin.email ? (
          <p className="text-xs text-brand-black/60">{admin.email}</p>
        ) : null}
      </td>
      <td className="px-3 py-3">
        <span className="text-brand-black/80">{roleLabel}</span>
        {admin.is_protected ? (
          <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
            Protected
          </span>
        ) : null}
      </td>
      <td className="px-3 py-3">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            admin.is_active
              ? "bg-brand-green/10 text-brand-green"
              : "bg-neutral-200 text-brand-black/60"
          }`}
        >
          {admin.is_active ? "Active" : admin.is_removed ? "Removed" : "Inactive"}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-3">
        {canEdit ? (
          <button
            type="button"
            disabled={busy}
            className="font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        ) : (
          <span className="text-brand-black/40">—</span>
        )}
      </td>
    </tr>
  );
}

function OfficeCheckboxGroup({
  label,
  offices,
  selected,
  onChange,
  disabled,
}: {
  label: string;
  offices: PortalBootstrap["offices"];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  if (offices.length === 0) {
    return <p className="text-sm text-brand-black/60">No offices configured yet.</p>;
  }

  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-brand-black">{label}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {offices.map((office) => (
          <label key={office.id} className="flex items-center gap-2 text-sm text-brand-black">
            <input
              type="checkbox"
              checked={selected.includes(office.id)}
              disabled={disabled}
              onChange={() => {
                onChange(
                  selected.includes(office.id)
                    ? selected.filter((id) => id !== office.id)
                    : [...selected, office.id]
                );
              }}
            />
            {office.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function EsStaffListItem({
  staff,
  offices,
  busy,
  officeName,
  isSuperAdmin,
  onViewProfile,
  onViewClients,
  onSave,
  onSendLoginEmail,
  onSetAsTransitionSpecialist,
  onSetAsEmploymentSpecialist,
  onSetAsTransitionInstructor,
  onPromote,
  onRestore,
  onDelete,
  onHardDelete,
}: {
  staff: EsStaffRow;
  offices: PortalBootstrap["offices"];
  busy: boolean;
  officeName: (id: string | null) => string;
  isSuperAdmin?: boolean;
  onViewProfile?: () => void;
  onViewClients?: () => void;
  onSave: (payload: {
    full_name: string;
    is_active: boolean;
    office_ids: string[];
  }) => Promise<void>;
  onSendLoginEmail?: () => Promise<void>;
  onSetAsTransitionSpecialist?: () => Promise<void>;
  onSetAsEmploymentSpecialist?: () => Promise<void>;
  onSetAsTransitionInstructor?: () => Promise<void>;
  onPromote?: () => Promise<void>;
  onRestore?: () => Promise<void>;
  onDelete: () => Promise<void>;
  onHardDelete?: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(staff.full_name ?? staff.display_name);
  const [isActive, setIsActive] = useState(staff.is_active);
  const [officeIds, setOfficeIds] = useState(staff.office_ids);
  const positionLabel =
    staff.role === "transition_specialist"
      ? "Transition Specialist"
      : "Employment Specialist";

  useEffect(() => {
    setName(staff.full_name ?? staff.display_name);
    setIsActive(staff.is_active);
    setOfficeIds(staff.office_ids);
  }, [staff]);

  const officeLabels =
    staff.office_ids.length > 0
      ? staff.office_ids.map((id) => officeName(id)).join(", ")
      : "—";

  if (editing && !staff.is_removed) {
    return (
      <>
        <tr className="border-t border-neutral-100 bg-neutral-50/80">
          <td className="px-3 py-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mb-1 w-full min-w-[140px] rounded border border-neutral-300 px-2 py-1 text-sm"
              placeholder="Full name"
              disabled={busy}
            />
            <p className="text-xs text-brand-black/60">{staff.email || "—"}</p>
          </td>
          <td className="px-3 py-3 text-sm text-brand-black/70">{positionLabel}</td>
          <td className="px-3 py-3">
            <OfficeCheckboxGroup
              label=""
              offices={offices}
              selected={officeIds}
              disabled={busy}
              onChange={setOfficeIds}
            />
          </td>
          <td className="px-3 py-3 text-brand-black/70">{staff.client_count}</td>
          <td className="px-3 py-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isActive}
                disabled={busy}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Active
            </label>
          </td>
          <td className="px-3 py-3 text-sm text-brand-black/55">Editing…</td>
        </tr>
        <tr className="border-t border-neutral-100 bg-neutral-50/80">
          <td colSpan={6} className="px-3 pb-4 pt-1">
            <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3">
              <button
                type="button"
                disabled={busy || !name.trim()}
                className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
                onClick={() =>
                  void onSave({
                    full_name: name.trim(),
                    is_active: isActive,
                    office_ids: officeIds,
                  }).then(() => setEditing(false))
                }
              >
                Save
              </button>
              <button
                type="button"
                disabled={busy}
                className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-brand-black hover:bg-white disabled:opacity-60"
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
              {onSendLoginEmail ? (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-brand-black hover:bg-white disabled:opacity-60"
                  onClick={() => void onSendLoginEmail()}
                >
                  Send login email
                </button>
              ) : null}
              {onSetAsTransitionSpecialist ? (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-brand-black hover:bg-white disabled:opacity-60"
                  onClick={() => void onSetAsTransitionSpecialist()}
                >
                  Set as Transition Specialist
                </button>
              ) : null}
              {onSetAsEmploymentSpecialist ? (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-brand-black hover:bg-white disabled:opacity-60"
                  onClick={() => void onSetAsEmploymentSpecialist()}
                >
                  Set as Employment Specialist
                </button>
              ) : null}
              {onSetAsTransitionInstructor ? (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-brand-black hover:bg-white disabled:opacity-60"
                  onClick={() => void onSetAsTransitionInstructor()}
                >
                  Set as Transition Instructor
                </button>
              ) : null}
              {onPromote ? (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-brand-black hover:bg-white disabled:opacity-60"
                  onClick={() => void onPromote()}
                >
                  Promote to Regional Supervisor
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy}
                className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                onClick={() => void onDelete()}
              >
                Remove
              </button>
            </div>
          </td>
        </tr>
      </>
    );
  }

  return (
    <tr className="border-t border-neutral-100">
      <td className="px-3 py-3">
        {onViewProfile ? (
          <button
            type="button"
            className="font-medium text-brand-green hover:underline"
            onClick={onViewProfile}
          >
            {staff.display_name}
          </button>
        ) : (
          <p className="font-medium text-brand-black">{staff.display_name}</p>
        )}
        {staff.email && staff.display_name !== staff.email ? (
          <p className="text-xs text-brand-black/60">{staff.email}</p>
        ) : null}
      </td>
      <td className="px-3 py-3 text-sm">{positionLabel}</td>
      <td className="px-3 py-3">{officeLabels}</td>
      <td className="px-3 py-3">
        {onViewClients ? (
          <button
            type="button"
            className="font-medium text-brand-green hover:underline"
            onClick={onViewClients}
          >
            {staff.client_count}
          </button>
        ) : (
          staff.client_count
        )}
      </td>
      <td className="px-3 py-3">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            staff.is_active
              ? "bg-brand-green/10 text-brand-green"
              : "bg-neutral-200 text-brand-black/60"
          }`}
        >
          {staff.is_active ? "Active" : staff.is_removed ? "Removed" : "Inactive"}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-3">
        {staff.is_removed ? (
          isSuperAdmin ? (
            <>
              {onRestore ? (
                <button
                  type="button"
                  disabled={busy}
                  className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
                  onClick={() => void onRestore()}
                >
                  Restore
                </button>
              ) : null}
              {onHardDelete ? (
                <button
                  type="button"
                  disabled={busy}
                  className="text-red-700 hover:underline disabled:opacity-60"
                  onClick={() => void onHardDelete()}
                >
                  Permanently delete
                </button>
              ) : null}
            </>
          ) : null
        ) : (
          <button
            type="button"
            disabled={busy}
            className="font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        )}
      </td>
    </tr>
  );
}

function CounselorStaffListItem({
  counselor,
  offices,
  busy,
  officeName,
  onViewProfile,
  onViewClients,
  onSave,
  onDelete,
  onCombine,
  onEnableLogin,
}: {
  counselor: CounselorStaffRow;
  offices: PortalBootstrap["offices"];
  busy: boolean;
  officeName: (id: string | null) => string;
  onViewProfile?: () => void;
  onViewClients?: () => void;
  onCombine?: () => void;
  onSave: (payload: {
    full_name: string;
    email?: string;
    is_active?: boolean;
    office_ids: string[];
    silent_add?: boolean;
    activate_from_contact_email?: boolean;
  }) => Promise<void>;
  onEnableLogin?: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(counselor.full_name);
  const [email, setEmail] = useState(counselor.email ?? counselor.contact_email ?? "");
  const [isActive, setIsActive] = useState(counselor.is_active);
  const [officeIds, setOfficeIds] = useState(
    counselor.office_ids.length > 0
      ? counselor.office_ids
      : counselor.office_id
        ? [counselor.office_id]
        : []
  );
  const [silentAdd, setSilentAdd] = useState(true);

  useEffect(() => {
    setName(counselor.full_name);
    setEmail(counselor.email ?? counselor.contact_email ?? "");
    setIsActive(counselor.is_active);
    setOfficeIds(
      counselor.office_ids.length > 0
        ? counselor.office_ids
        : counselor.office_id
          ? [counselor.office_id]
          : []
    );
    setSilentAdd(true);
  }, [counselor]);

  const officeLabels =
    (counselor.office_ids.length > 0
      ? counselor.office_ids
      : counselor.office_id
        ? [counselor.office_id]
        : []
    )
      .map((id) => officeName(id))
      .join(", ") || "—";

  if (editing) {
    return (
      <tr className="border-t border-neutral-100 bg-neutral-50/80">
        <td className="px-3 py-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mb-1 w-full min-w-[140px] rounded border border-neutral-300 px-2 py-1 text-sm"
            placeholder="Full name"
            disabled={busy}
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full min-w-[140px] rounded border border-neutral-300 px-2 py-1 text-sm"
            placeholder={
              counselor.contact_email ? "Referral email on file" : "Login email (optional)"
            }
            disabled={busy || counselor.has_login}
          />
          {!counselor.has_login && counselor.contact_email ? (
            <p className="mt-1 text-xs text-brand-black/55">
              Referral email: {counselor.contact_email}
            </p>
          ) : null}
        </td>
        <td className="px-3 py-3">
          <OfficeCheckboxGroup
            label=""
            offices={offices}
            selected={officeIds}
            disabled={busy}
            onChange={setOfficeIds}
          />
        </td>
        <td className="px-3 py-3 text-brand-black/70">{counselor.client_count}</td>
        <td className="px-3 py-3">
          {counselor.has_login ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isActive}
                disabled={busy}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Active login
            </label>
          ) : (
            <div className="space-y-2">
              <span className="text-xs text-brand-black/60">
                {counselor.contact_email
                  ? "Roster only — enable login from referral email"
                  : "Roster only — add email for login"}
              </span>
              {email.trim() || counselor.contact_email ? (
                <label className="flex items-start gap-2 text-xs text-brand-black/70">
                  <input
                    type="checkbox"
                    checked={silentAdd}
                    onChange={(e) => setSilentAdd(e.target.checked)}
                    disabled={busy}
                    className="mt-0.5"
                  />
                  <span>Enable login without sending welcome email</span>
                </label>
              ) : null}
            </div>
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-3">
          <button
            type="button"
            disabled={busy || !name.trim() || officeIds.length === 0}
            className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={() =>
              void onSave({
                full_name: name.trim(),
                ...(counselor.has_login
                  ? { is_active: isActive }
                  : (() => {
                      if (!email.trim() && !counselor.contact_email) return {};
                      const referralEmail = counselor.contact_email?.trim().toLowerCase() ?? "";
                      const loginEmail = email.trim().toLowerCase();
                      if (
                        silentAdd &&
                        referralEmail &&
                        (!loginEmail || loginEmail === referralEmail)
                      ) {
                        return { activate_from_contact_email: true, silent_add: true };
                      }
                      if (loginEmail) {
                        return { email: email.trim(), silent_add: silentAdd };
                      }
                      return {};
                    })()),
                office_ids: officeIds,
              }).then(() => setEditing(false))
            }
          >
            Save
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-brand-black/60 hover:underline disabled:opacity-60"
            onClick={() => setEditing(false)}
          >
            Cancel
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-neutral-100">
      <td className="px-3 py-3">
        {onViewProfile ? (
          <button
            type="button"
            className="font-medium text-brand-green hover:underline"
            onClick={onViewProfile}
          >
            {counselor.full_name}
          </button>
        ) : (
          <p className="font-medium text-brand-black">{counselor.full_name}</p>
        )}
        {counselor.email ? (
          <p className="text-xs text-brand-black/60">{counselor.email}</p>
        ) : counselor.contact_email ? (
          <p className="text-xs text-brand-black/60">Referral: {counselor.contact_email}</p>
        ) : (
          <p className="text-xs text-amber-700">No email on file</p>
        )}
      </td>
      <td className="px-3 py-3">{officeLabels}</td>
      <td className="px-3 py-3">
        {onViewClients ? (
          <button
            type="button"
            className="font-medium text-brand-green hover:underline"
            onClick={onViewClients}
          >
            {counselor.client_count}
          </button>
        ) : (
          counselor.client_count
        )}
      </td>
      <td className="px-3 py-3">
        {!counselor.has_login ? (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
            No login
          </span>
        ) : (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              counselor.is_active
                ? "bg-brand-green/10 text-brand-green"
                : "bg-neutral-200 text-brand-black/60"
            }`}
          >
            {counselor.is_active ? "View-only · Active" : "Inactive"}
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-3">
        {!counselor.has_login && counselor.contact_email && onEnableLogin ? (
          <button
            type="button"
            disabled={busy}
            className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={() => void onEnableLogin()}
          >
            Enable login
          </button>
        ) : null}
        {onCombine ? (
          <button
            type="button"
            disabled={busy}
            className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={onCombine}
          >
            Combine
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
        <button
          type="button"
          disabled={busy}
          className="text-red-700 hover:underline disabled:opacity-60"
          onClick={() => void onDelete()}
        >
          Delete
        </button>
      </td>
    </tr>
  );
}

function SupervisorStaffListItem({
  staff,
  offices,
  busy,
  officeName,
  onViewProfile,
  onViewClients,
  onSave,
  onSendLoginEmail,
  onDemote,
  onDelete,
}: {
  staff: SupervisorStaffRow;
  offices: PortalBootstrap["offices"];
  busy: boolean;
  officeName: (id: string | null) => string;
  onViewProfile?: () => void;
  onViewClients?: () => void;
  onSave: (payload: {
    full_name: string;
    is_active: boolean;
    office_ids: string[];
  }) => Promise<void>;
  onSendLoginEmail?: () => Promise<void>;
  onDemote?: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(staff.full_name ?? staff.display_name);
  const [isActive, setIsActive] = useState(staff.is_active);
  const [officeIds, setOfficeIds] = useState(staff.office_ids);

  useEffect(() => {
    setName(staff.full_name ?? staff.display_name);
    setIsActive(staff.is_active);
    setOfficeIds(staff.office_ids);
  }, [staff]);

  const officeLabels =
    staff.office_ids.length > 0
      ? staff.office_ids.map((id) => officeName(id)).join(", ")
      : "—";

  if (editing) {
    return (
      <tr className="border-t border-neutral-100 bg-neutral-50/80">
        <td className="px-3 py-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mb-1 w-full min-w-[140px] rounded border border-neutral-300 px-2 py-1 text-sm"
            disabled={busy}
          />
          <p className="text-xs text-brand-black/60">{staff.email}</p>
        </td>
        <td className="px-3 py-3">
          <OfficeCheckboxGroup
            label=""
            offices={offices}
            selected={officeIds}
            disabled={busy}
            onChange={setOfficeIds}
          />
        </td>
        <td className="px-3 py-3 text-brand-black/70">{staff.es_count}</td>
        <td className="px-3 py-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              disabled={busy}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Active
          </label>
        </td>
        <td className="whitespace-nowrap px-3 py-3">
          <button
            type="button"
            disabled={busy || !name.trim()}
            className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={() =>
              void onSave({
                full_name: name.trim(),
                is_active: isActive,
                office_ids: officeIds,
              }).then(() => setEditing(false))
            }
          >
            Save
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-brand-black/60 hover:underline disabled:opacity-60"
            onClick={() => setEditing(false)}
          >
            Cancel
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-neutral-100">
      <td className="px-3 py-3">
        {onViewProfile ? (
          <button
            type="button"
            className="font-medium text-brand-green hover:underline"
            onClick={onViewProfile}
          >
            {staff.display_name}
          </button>
        ) : (
          <p className="font-medium text-brand-black">{staff.display_name}</p>
        )}
        {staff.email && staff.display_name !== staff.email ? (
          <p className="text-xs text-brand-black/60">{staff.email}</p>
        ) : null}
      </td>
      <td className="px-3 py-3">{officeLabels}</td>
      <td className="px-3 py-3">
        {onViewClients ? (
          <button
            type="button"
            className="font-medium text-brand-green hover:underline"
            onClick={onViewClients}
          >
            {staff.es_count}
          </button>
        ) : (
          staff.es_count
        )}
      </td>
      <td className="px-3 py-3">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            staff.is_active
              ? "bg-brand-green/10 text-brand-green"
              : "bg-neutral-200 text-brand-black/60"
          }`}
        >
          {staff.is_active ? "Active" : "Inactive"}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-3">
        <button
          type="button"
          disabled={busy}
          className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
        {onSendLoginEmail ? (
          <button
            type="button"
            disabled={busy}
            className="mr-3 font-medium text-brand-black/75 hover:underline disabled:opacity-60"
            onClick={() => void onSendLoginEmail()}
          >
            Send login email
          </button>
        ) : null}
        {onDemote ? (
          <button
            type="button"
            disabled={busy}
            className="mr-3 font-medium text-brand-black/75 hover:underline disabled:opacity-60"
            onClick={() => void onDemote()}
          >
            Demote to Employment Specialist
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          className="text-red-700 hover:underline disabled:opacity-60"
          onClick={() => void onDelete()}
        >
          Delete
        </button>
      </td>
    </tr>
  );
}

function GvraSupervisorStaffListItem({
  staff,
  offices,
  busy,
  officeName,
  onSave,
  onSendLoginEmail,
  onDelete,
}: {
  staff: GvraSupervisorStaffRow;
  offices: PortalBootstrap["offices"];
  busy: boolean;
  officeName: (id: string | null) => string;
  onSave: (payload: {
    full_name: string;
    is_active: boolean;
    office_ids: string[];
  }) => Promise<void>;
  onSendLoginEmail?: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(staff.full_name ?? staff.display_name);
  const [isActive, setIsActive] = useState(staff.is_active);
  const [officeIds, setOfficeIds] = useState(staff.office_ids);

  useEffect(() => {
    setName(staff.full_name ?? staff.display_name);
    setIsActive(staff.is_active);
    setOfficeIds(staff.office_ids);
  }, [staff]);

  const officeLabels =
    staff.office_ids.length > 0
      ? staff.office_ids.map((id) => officeName(id)).join(", ")
      : "—";

  if (editing) {
    return (
      <tr className="border-t border-neutral-100 bg-neutral-50/80">
        <td className="px-3 py-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mb-1 w-full min-w-[140px] rounded border border-neutral-300 px-2 py-1 text-sm"
            disabled={busy}
          />
          <p className="text-xs text-brand-black/60">{staff.email}</p>
        </td>
        <td className="px-3 py-3">
          <OfficeCheckboxGroup
            label=""
            offices={offices}
            selected={officeIds}
            disabled={busy}
            onChange={setOfficeIds}
          />
        </td>
        <td className="px-3 py-3 text-brand-black/70">{staff.counselor_count}</td>
        <td className="px-3 py-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              disabled={busy}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Active
          </label>
        </td>
        <td className="whitespace-nowrap px-3 py-3">
          <button
            type="button"
            disabled={busy || !name.trim() || officeIds.length === 0}
            className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={() =>
              void onSave({
                full_name: name.trim(),
                is_active: isActive,
                office_ids: officeIds,
              }).then(() => setEditing(false))
            }
          >
            Save
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-brand-black/60 hover:underline disabled:opacity-60"
            onClick={() => setEditing(false)}
          >
            Cancel
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-neutral-100">
      <td className="px-3 py-3">
        <p className="font-medium text-brand-black">{staff.display_name}</p>
        {staff.email && staff.display_name !== staff.email ? (
          <p className="text-xs text-brand-black/60">{staff.email}</p>
        ) : null}
      </td>
      <td className="px-3 py-3">{officeLabels}</td>
      <td className="px-3 py-3">{staff.counselor_count}</td>
      <td className="px-3 py-3">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            staff.is_active
              ? "bg-brand-green/10 text-brand-green"
              : "bg-neutral-200 text-brand-black/60"
          }`}
        >
          {staff.is_active ? "Active" : "Inactive"}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-3">
        <button
          type="button"
          disabled={busy}
          className="mr-3 font-medium text-brand-green hover:underline disabled:opacity-60"
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
        {onSendLoginEmail ? (
          <button
            type="button"
            disabled={busy}
            className="mr-3 font-medium text-brand-black/75 hover:underline disabled:opacity-60"
            onClick={() => void onSendLoginEmail()}
          >
            Send login email
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          className="text-red-700 hover:underline disabled:opacity-60"
          onClick={() => void onDelete()}
        >
          Remove
        </button>
      </td>
    </tr>
  );
}

type OfficeRow = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  is_hidden?: boolean;
};

function OfficeListItem({
  office,
  canManage,
  canToggleVisibility,
  busy,
  onSave,
  onToggleHidden,
  onDelete,
}: {
  office: OfficeRow;
  canManage: boolean;
  canToggleVisibility: boolean;
  busy: boolean;
  onSave: (payload: { name: string; city: string; state: string }) => Promise<void>;
  onToggleHidden: (isHidden: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [baseName, setBaseName] = useState(() => officeBaseName(office.name));
  const [districtOrRegion, setDistrictOrRegion] = useState(() =>
    inferDistrictOrRegionFromOffice(office)
  );
  const [city, setCity] = useState(office.city ?? "");
  const [state, setState] = useState(office.state ?? "GA");

  useEffect(() => {
    setBaseName(officeBaseName(office.name));
    setDistrictOrRegion(inferDistrictOrRegionFromOffice(office));
    setCity(office.city ?? "");
    setState(office.state ?? "GA");
  }, [office]);

  useEffect(() => {
    if (!editing) return;
    setDistrictOrRegion((current) => coerceDistrictOrRegionForState(current, state));
  }, [editing, state]);

  if (editing && canManage) {
    return (
      <li className="space-y-2 px-4 py-3 text-sm">
        <div className="flex flex-wrap gap-2">
          <input
            value={baseName}
            onChange={(e) => setBaseName(e.target.value)}
            placeholder="Office location name"
            className="min-w-[140px] flex-1 rounded-lg border border-neutral-300 px-3 py-1.5"
            disabled={busy}
          />
          <select
            value={state}
            onChange={(e) => setState(e.target.value)}
            className="rounded-lg border border-neutral-300 px-3 py-1.5"
            aria-label="State"
            disabled={busy}
          >
            <option value="GA">GA</option>
          </select>
          <OfficeDistrictRegionSelect
            state={state}
            value={districtOrRegion}
            onChange={setDistrictOrRegion}
            disabled={busy}
          />
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="City"
            className="min-w-[120px] rounded-lg border border-neutral-300 px-3 py-1.5"
            disabled={busy}
          />
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            disabled={busy || !baseName.trim() || !districtOrRegion}
            className="font-medium text-brand-green hover:underline disabled:opacity-60"
            onClick={() =>
              void onSave({
                name: buildOfficeDisplayName(baseName, districtOrRegion),
                city: city.trim(),
                state,
              }).then(() => setEditing(false))
            }
          >
            Save
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-brand-black/60 hover:underline disabled:opacity-60"
            onClick={() => {
              setBaseName(officeBaseName(office.name));
              setDistrictOrRegion(inferDistrictOrRegionFromOffice(office));
              setCity(office.city ?? "");
              setState(office.state ?? "GA");
              setEditing(false);
            }}
          >
            Cancel
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-brand-black">{office.name}</p>
          {office.is_hidden ? (
            <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-xs font-medium text-neutral-700">
              Hidden
            </span>
          ) : null}
        </div>
        {office.city || office.state ? (
          <p className="text-xs text-brand-black/60">
            {[office.city, office.state].filter(Boolean).join(", ")}
          </p>
        ) : null}
        {office.is_hidden ? (
          <p className="mt-1 text-xs text-brand-black/55">
            Hidden from admin and supervisor office pickers.
          </p>
        ) : null}
      </div>
      {canManage || canToggleVisibility ? (
        <div className="flex flex-wrap gap-3">
          {canToggleVisibility ? (
            <button
              type="button"
              disabled={busy}
              className="font-medium text-brand-black/70 hover:underline disabled:opacity-60"
              onClick={() => void onToggleHidden(!office.is_hidden)}
            >
              {office.is_hidden ? "Show office" : "Hide office"}
            </button>
          ) : null}
          {canManage ? (
            <>
              <button
                type="button"
                disabled={busy}
                className="font-medium text-brand-green hover:underline disabled:opacity-60"
                onClick={() => setEditing(true)}
              >
                Edit
              </button>
              <button
                type="button"
                disabled={busy}
                className="text-red-700 hover:underline disabled:opacity-60"
                onClick={() => void onDelete()}
              >
                Delete
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function AssignmentCard<T extends LinkRow>({
  title,
  description,
  busy,
  leftOptions,
  rightOptions,
  links,
  onAdd,
  onRemove,
  labelLink,
}: {
  title: string;
  description: string;
  busy: boolean;
  leftOptions: { id: string; label: string }[];
  rightOptions: { id: string; label: string }[];
  links: T[];
  onAdd: (leftId: string, rightId: string) => void;
  onRemove: (id: string) => void;
  labelLink: (link: T) => string;
}) {
  const [left, setLeft] = useState(leftOptions[0]?.id ?? "");
  const [right, setRight] = useState(rightOptions[0]?.id ?? "");

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <h3 className="font-semibold text-brand-black">{title}</h3>
      <p className="mt-1 text-xs text-brand-black/65">{description}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <select
          value={left}
          onChange={(e) => setLeft(e.target.value)}
          className="min-w-[140px] flex-1 rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
        >
          {leftOptions.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          value={right}
          onChange={(e) => setRight(e.target.value)}
          className="min-w-[140px] flex-1 rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
        >
          {rightOptions.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy || !left || !right}
          onClick={() => onAdd(left, right)}
          className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          Add
        </button>
      </div>
      <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto text-sm">
        {links.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-2 rounded bg-neutral-50 px-2 py-1">
            <span className="truncate">{labelLink(l)}</span>
            <button
              type="button"
              disabled={busy}
              className="shrink-0 text-red-700 hover:underline"
              onClick={() => onRemove(l.id)}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
