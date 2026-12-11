"use client";

import {
  ClientListPaginationControls,
  useClientListPagination,
} from "@/components/client-list-pagination";
import { CaseloadTriageIcons } from "@/components/caseload-triage-icons";
import { LegacyTraditionalSeBadge } from "@/components/legacy-traditional-se-badge";
import {
  RESPONSIVE_TABLE_CLASS,
  ResponsiveTableShell,
} from "@/components/responsive-table-shell";
import { EsNaturalSupportButton } from "@/app/dashboard/clients/es-natural-support-button";
import { restoreArchivedClient } from "@/app/dashboard/clients/[id]/actions";
import type { AuthorizationWarningListFlag } from "@wayfinder/supabase/authorization-warnings-shared";
import type { CaseloadTriageFlag } from "@wayfinder/supabase/caseload-triage";
import { friendlyClientError } from "@wayfinder/supabase/error-log";
import {
  matchesCaseloadLegacyFilter,
  type CaseloadLegacyFilter,
} from "@wayfinder/supabase/legacy-traditional-se";
import { AuthorizationWarningBadge } from "@/components/authorization-warning-badge";
import { IjpCollectSignatureModal } from "@/components/ijp-collect-signature-modal";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

export type EsClientListRow = {
  id: string;
  displayName: string;
  serviceLabel: string;
  stageLabel: string;
  overdue: boolean;
  archived: boolean;
  pendingArchive: boolean;
  triageFlags: CaseloadTriageFlag[];
  ijpSignatureMonthLabel?: string | null;
  ijpCollectSignatureOpen?: boolean;
  authorizationWarning?: AuthorizationWarningListFlag | null;
  /** Staff-only Legacy TSE badge (never Counselor View / PDFs). */
  showLegacyBadge?: boolean;
};

type Props = {
  clients: EsClientListRow[];
  includeArchived: boolean;
  canManageSupport: boolean;
};

const FILTER_OPTIONS: Array<{ id: CaseloadLegacyFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "billable", label: "Billable" },
  { id: "legacy", label: "Legacy" },
];

export function EsClientsTable({ clients, includeArchived, canManageSupport }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [legacyFilter, setLegacyFilter] = useState<CaseloadLegacyFilter>("all");
  const [ijpModal, setIjpModal] = useState<{ clientId: string; label: string } | null>(null);

  const filteredClients = useMemo(
    () =>
      clients.filter((c) =>
        matchesCaseloadLegacyFilter(legacyFilter, c.showLegacyBadge === true)
      ),
    [clients, legacyFilter]
  );

  const { pageSize, setPageSize, page, setPage, totalPages, pageItems, totalCount } =
    useClientListPagination(filteredClients);

  function restore(clientId: string, name: string) {
    if (
      !confirm(
        `Restore ${name} to an active stage? They will return to your active caseload.`
      )
    ) {
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        await restoreArchivedClient(clientId);
        router.refresh();
      } catch (e) {
        setError(friendlyClientError(e));
      }
    });
  }

  return (
    <div className="mt-8 space-y-3">
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex rounded-lg border border-neutral-200 bg-white p-0.5 text-sm"
          role="group"
          aria-label="Caseload filter"
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = legacyFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setLegacyFilter(opt.id);
                  setPage(1);
                }}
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
        <ClientListPaginationControls
          pageSize={pageSize}
          onPageSizeChange={setPageSize}
          page={page}
          totalPages={totalPages}
          totalCount={totalCount}
          onPageChange={setPage}
        />
      </div>
      <ResponsiveTableShell>
        <table className={RESPONSIVE_TABLE_CLASS}>
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50">
              <th className="px-4 py-3 font-semibold text-brand-black">Name</th>
              <th className="px-4 py-3 font-semibold text-brand-black">Current service</th>
              <th className="px-4 py-3 font-semibold text-brand-black">Current stage</th>
              <th className="px-4 py-3 font-semibold text-brand-black">Messages</th>
              <th className="px-4 py-3 font-semibold text-brand-black">Support</th>
              <th className="px-4 py-3 font-semibold text-brand-black">IJP</th>
              {includeArchived ? (
                <th className="px-4 py-3 font-semibold text-brand-black">Actions</th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {filteredClients.length === 0 ? (
              <tr>
                <td
                  colSpan={includeArchived ? 7 : 6}
                  className="px-4 py-8 text-center text-brand-black/70"
                >
                  {includeArchived
                    ? "No closed or archived clients assigned to you."
                    : legacyFilter === "legacy"
                      ? "No Legacy Traditional Supported Employment clients on this caseload."
                      : legacyFilter === "billable"
                        ? "No billable (non-Legacy) clients match this filter."
                        : "No active clients assigned yet. New clients are added by your program administrator, or turn on View archived."}
                </td>
              </tr>
            ) : (
              pageItems.map((c) => (
                <tr
                  key={c.id}
                  className="border-b border-neutral-100 last:border-0 hover:bg-neutral-50/80"
                >
                  <td className="px-4 py-3">
                    <Link
                      href={`/dashboard/clients/${c.id}`}
                      className="font-medium text-brand-black underline decoration-brand-green/40 underline-offset-2 hover:decoration-brand-green"
                    >
                      {c.displayName}
                    </Link>
                    {c.showLegacyBadge ? <LegacyTraditionalSeBadge /> : null}
                    <CaseloadTriageIcons flags={c.triageFlags} />
                    <AuthorizationWarningBadge flag={c.authorizationWarning} />
                    {c.ijpSignatureMonthLabel ? (
                      <span
                        className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900"
                        title={c.ijpSignatureMonthLabel}
                      >
                        Signature needed
                      </span>
                    ) : null}
                    {c.archived ? (
                      <span className="ml-2 rounded-full bg-neutral-200 px-2 py-0.5 text-xs font-semibold uppercase text-brand-black/60">
                        Archived
                      </span>
                    ) : c.pendingArchive ? (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold uppercase text-amber-900">
                        Closing
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-brand-black">{c.serviceLabel}</td>
                  <td className="px-4 py-3 text-brand-black">{c.stageLabel}</td>
                  <td className="px-4 py-3">
                    {c.overdue ? (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold uppercase text-red-700">
                        Needs reply
                      </span>
                    ) : (
                      <span className="text-brand-black/45">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {canManageSupport ? (
                      <EsNaturalSupportButton clientId={c.id} clientLabel={c.displayName} />
                    ) : (
                      <span className="text-brand-black/45">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {c.ijpCollectSignatureOpen ? (
                      <button
                        type="button"
                        className="rounded-lg bg-brand-green px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
                        onClick={() =>
                          setIjpModal({ clientId: c.id, label: c.displayName })
                        }
                      >
                        Collect IJP signature
                      </button>
                    ) : (
                      <span className="text-brand-black/45">—</span>
                    )}
                  </td>
                  {includeArchived ? (
                    <td className="px-4 py-3">
                      {c.archived || c.pendingArchive ? (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => restore(c.id, c.displayName)}
                          className="text-sm font-semibold text-brand-green hover:underline disabled:opacity-50"
                        >
                          Restore
                        </button>
                      ) : (
                        <span className="text-brand-black/45">—</span>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </ResponsiveTableShell>
      <ClientListPaginationControls
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        page={page}
        totalPages={totalPages}
        totalCount={totalCount}
        onPageChange={setPage}
      />
      {ijpModal ? (
        <IjpCollectSignatureModal
          clientId={ijpModal.clientId}
          clientLabel={ijpModal.label}
          open
          onClose={() => setIjpModal(null)}
        />
      ) : null}
    </div>
  );
}
