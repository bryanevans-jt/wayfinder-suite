"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PreEtsMyCompliancePanel } from "@/components/pre-ets-my-compliance-panel";
import { PreEtsAssignmentsPanel } from "@/components/pre-ets-assignments-panel";
import { PreEtsAuthorizationsPanel } from "@/components/pre-ets-authorizations-panel";
import { PreEtsCompliancePanel } from "@/components/pre-ets-compliance-panel";
import { PreEtsHrPanel } from "@/components/pre-ets-hr-panel";
import { PreEtsInvoicePanel } from "@/components/pre-ets-invoice-panel";
import { PreEtsSchedulePanel } from "@/components/pre-ets-schedule-panel";
import { PreEtsSearchPanel } from "@/components/pre-ets-search-panel";
import { PreEtsSessionsPanel } from "@/components/pre-ets-sessions-panel";
import { PreEtsPipelinePanel } from "@/components/pre-ets-pipeline-panel";
import { PreEtsSetupPanel } from "@/components/pre-ets-setup-panel";
import { PreEtsServingMetricsPanel } from "@/components/pre-ets-serving-metrics-panel";
import { PreEtsWorksheetPanel } from "@/components/pre-ets-worksheet-panel";

type Tab =
  | "worksheets"
  | "pipeline"
  | "authorizations"
  | "schedule"
  | "sessions"
  | "compliance"
  | "my-compliance"
  | "invoices"
  | "hr"
  | "search"
  | "assignments"
  | "setup"
  | "serving";

type AccessPayload = {
  access?: {
    canAccess: boolean;
    canManageSettings: boolean;
    canAccounts: boolean;
    canSupervise: boolean;
    canManageSetup: boolean;
    canDeliver: boolean;
    canViewHr: boolean;
    canUploadPlanningWorksheets?: boolean;
    canFinalizeAuthorizations?: boolean;
    canViewPipeline?: boolean;
  };
  settings?: {
    school_year: string;
    module_enabled: boolean;
    submission_deadline_hours: number;
    ytd_unit_warning_threshold: number;
  };
};

export function PreEtsWorkspace() {
  const searchParams = useSearchParams();
  const [data, setData] = useState<AccessPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("worksheets");

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (
      tabParam === "worksheets" ||
      tabParam === "pipeline" ||
      tabParam === "authorizations" ||
      tabParam === "schedule" ||
      tabParam === "sessions" ||
      tabParam === "search" ||
      tabParam === "compliance" ||
      tabParam === "my-compliance" ||
      tabParam === "invoices" ||
      tabParam === "assignments" ||
      tabParam === "setup" ||
      tabParam === "serving" ||
      tabParam === "hr"
    ) {
      setTab(tabParam);
    }
  }, [searchParams]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/pre-ets/access");
      const json = (await res.json()) as AccessPayload & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "You do not have access to Pre-ETS.");
        return;
      }
      setData(json);
      if (json.access?.canViewHr && !json.access.canAccounts && !json.access.canSupervise && !json.access.canDeliver) {
        setTab("hr");
      }
    })();
  }, []);

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        {error}
      </div>
    );
  }

  if (!data?.access) {
    return <p className="text-sm text-brand-black/60">Loading Pre-ETS…</p>;
  }

  const { access, settings } = data;

  const isHrOnly =
    access.canViewHr &&
    !access.canAccounts &&
    !access.canSupervise &&
    !access.canDeliver;

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: "hr", label: "Ops overview", show: access.canViewHr },
    { id: "worksheets", label: "Worksheets", show: access.canUploadPlanningWorksheets ?? access.canAccounts },
    {
      id: "pipeline",
      label: "Schools & groups",
      show: (access.canViewPipeline ?? false) && !isHrOnly,
    },
    {
      id: "serving",
      label: "Serving analytics",
      show: (access.canViewPipeline ?? false) && !isHrOnly,
    },
    { id: "authorizations", label: "Rosters & auths", show: access.canAccess && !isHrOnly },
    { id: "setup", label: "Class setup", show: access.canManageSetup },
    { id: "schedule", label: "Schedule", show: access.canSupervise },
    { id: "assignments", label: "Assignments", show: access.canManageSetup },
    { id: "sessions", label: "Sessions & reports", show: access.canDeliver || access.canSupervise },
    { id: "my-compliance", label: "My documentation", show: access.canDeliver && !access.canSupervise },
    { id: "compliance", label: "Compliance", show: access.canSupervise },
    { id: "invoices", label: "Invoices", show: access.canAccounts },
    { id: "search", label: "Search", show: access.canAccess && !isHrOnly },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-green">
          Pre-Employment Transition Services
        </p>
        <h1 className="mt-1 text-2xl font-bold text-brand-black">Pre-ETS</h1>
        <p className="mt-2 max-w-2xl text-sm text-brand-black/70">
          School year <strong>{settings?.school_year ?? "—"}</strong>. Admin, Accounts Specialist,
          and Super Admin upload Pre-ETS spreadsheets (Accounts: support / auth-match; Admin /
          Super Admin: planning). Regional Supervisors do not upload. Accounts enter and correct
          authorization numbers and roster students (including after finalization); TS/TI work
          released rosters only.
        </p>
        {access.canManageSettings || access.canAccounts || access.canSupervise || access.canDeliver ? (
          <p className="mt-2 text-sm">
            <Link href="/dashboard/pre-ets/demo" className="font-semibold text-brand-green hover:underline">
              Process demo
            </Link>{" "}
            — authorization upload through field release.{" "}
            <Link
              href="/dashboard/pre-ets/demo/field-delivery"
              className="font-semibold text-brand-green hover:underline"
            >
              TS/TI roster &amp; CAR walkthrough
            </Link>{" "}
            — print roster, Activity Plan, signatures, and submit CAR.{" "}
            <Link
              href="/walkthrough/pre-ets/field-delivery"
              className="font-semibold text-brand-green hover:underline"
              target="_blank"
              rel="noreferrer"
            >
              Shareable training link
            </Link>
          </p>
        ) : null}
        {access.canManageSettings ? (
          <p className="mt-2 text-sm">
            <Link
              href="/dashboard/super-admin"
              className="font-semibold text-brand-green hover:underline"
            >
              Super Admin → Settings → Pre-ETS
            </Link>{" "}
            for Drive folders, templates, and role rollout.
          </p>
        ) : null}
      </header>

      <nav className="flex flex-wrap gap-2 border-b border-neutral-200 pb-3">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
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
      </nav>

      {tab === "hr" && access.canViewHr ? <PreEtsHrPanel /> : null}
      {tab === "worksheets" && (access.canUploadPlanningWorksheets ?? access.canAccounts) ? (
        <PreEtsWorksheetPanel />
      ) : null}
      {tab === "pipeline" && access.canViewPipeline ? <PreEtsPipelinePanel /> : null}
      {tab === "serving" && access.canViewPipeline ? <PreEtsServingMetricsPanel /> : null}
      {tab === "authorizations" ? <PreEtsAuthorizationsPanel /> : null}
      {tab === "setup" && access.canManageSetup ? <PreEtsSetupPanel /> : null}
      {tab === "schedule" && access.canSupervise ? <PreEtsSchedulePanel /> : null}
      {tab === "assignments" && access.canManageSetup ? <PreEtsAssignmentsPanel /> : null}
      {tab === "sessions" ? <PreEtsSessionsPanel /> : null}
      {tab === "my-compliance" && access.canDeliver && !access.canSupervise ? (
        <PreEtsMyCompliancePanel />
      ) : null}
      {tab === "compliance" && access.canSupervise ? <PreEtsCompliancePanel /> : null}
      {tab === "invoices" && access.canAccounts ? <PreEtsInvoicePanel /> : null}
      {tab === "search" ? <PreEtsSearchPanel /> : null}
    </div>
  );
}
