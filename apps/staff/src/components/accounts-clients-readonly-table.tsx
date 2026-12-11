"use client";

import {
  ClientListPaginationControls,
  useClientListPagination,
} from "@/components/client-list-pagination";
import { ViewArchivedToggle } from "@/components/view-archived-toggle";
import {
  CLIENT_PIPELINE_WHERE_LABELS,
  collectAccountsClientFilterOptions,
  filterAccountsClientListRows,
  sortAccountsClientListRows,
  type AccountsClientListRow,
  type AccountsClientListSortDir,
  type AccountsClientListSortKey,
  type ClientPipelineWhere,
} from "@/lib/accounts-client-list";
import { isRemovedFromEsCaseload } from "@wayfinder/supabase/client-archive";
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";

type Props = {
  rows: AccountsClientListRow[];
  /** When true, Closed/Archived clients are in `rows` and the toggle is shown checked. */
  includeArchived?: boolean;
  /** Hide the archived toggle (e.g. vocational director already always includes archived). */
  showArchivedToggle?: boolean;
};

function SortableHeader(props: {
  label: string;
  sortKey: AccountsClientListSortKey;
  activeKey: AccountsClientListSortKey;
  activeDir: AccountsClientListSortDir;
  onToggle: (key: AccountsClientListSortKey) => void;
}) {
  const active = props.activeKey === props.sortKey;
  const ariaSort = active
    ? props.activeDir === "asc"
      ? "ascending"
      : "descending"
    : "none";
  const indicator = active ? (props.activeDir === "asc" ? " ↑" : " ↓") : "";

  return (
    <th className="px-3 py-2 font-medium" aria-sort={ariaSort}>
      <button
        type="button"
        onClick={() => props.onToggle(props.sortKey)}
        className="inline-flex items-center gap-0.5 rounded text-left uppercase tracking-wide text-brand-black/55 hover:text-brand-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green"
      >
        {props.label}
        <span aria-hidden="true">{indicator}</span>
      </button>
    </th>
  );
}

export function AccountsClientsReadonlyTable({
  rows,
  includeArchived = false,
  showArchivedToggle = true,
}: Props) {
  const [query, setQuery] = useState("");
  const [officeFilter, setOfficeFilter] = useState("");
  const [specialistFilter, setSpecialistFilter] = useState("");
  const [counselorFilter, setCounselorFilter] = useState("");
  const [whereFilter, setWhereFilter] = useState<"" | ClientPipelineWhere>("");
  const [serviceFilter, setServiceFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [sortKey, setSortKey] = useState<AccountsClientListSortKey>("client");
  const [sortDir, setSortDir] = useState<AccountsClientListSortDir>("asc");

  const officeOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "officeName"),
    [rows]
  );
  const specialistOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "assignedEsName"),
    [rows]
  );
  const counselorOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "counselorName"),
    [rows]
  );
  const serviceOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "serviceName"),
    [rows]
  );
  const stageOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "stageTitle"),
    [rows]
  );

  const filtered = useMemo(
    () =>
      filterAccountsClientListRows(rows, query, {
        office: officeFilter,
        specialist: specialistFilter,
        counselor: counselorFilter,
        where: whereFilter,
        service: serviceFilter,
        stage: stageFilter,
      }),
    [
      rows,
      query,
      officeFilter,
      specialistFilter,
      counselorFilter,
      whereFilter,
      serviceFilter,
      stageFilter,
    ]
  );
  const sorted = useMemo(
    () => sortAccountsClientListRows(filtered, sortKey, sortDir),
    [filtered, sortKey, sortDir]
  );
  const { pageSize, setPageSize, page, setPage, totalPages, pageItems, totalCount } =
    useClientListPagination(sorted);

  const filtersActive =
    Boolean(query.trim()) ||
    Boolean(officeFilter) ||
    Boolean(specialistFilter) ||
    Boolean(counselorFilter) ||
    Boolean(whereFilter) ||
    Boolean(serviceFilter) ||
    Boolean(stageFilter);

  function toggleSort(nextKey: AccountsClientListSortKey) {
    setPage(1);
    if (sortKey === nextKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(nextKey);
    setSortDir("asc");
  }

  const selectClassName =
    "rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Search name or email…"
          aria-label="Search name or email"
          className="min-w-[180px] rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <select
          value={officeFilter}
          onChange={(e) => {
            setOfficeFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by office"
          className={selectClassName}
        >
          <option value="">All offices</option>
          {officeOptions.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          value={specialistFilter}
          onChange={(e) => {
            setSpecialistFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by Employment Specialist"
          className={selectClassName}
        >
          <option value="">All Employment Specialists</option>
          {specialistOptions.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          value={counselorFilter}
          onChange={(e) => {
            setCounselorFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by counselor"
          className={selectClassName}
        >
          <option value="">All counselors</option>
          {counselorOptions.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          value={whereFilter}
          onChange={(e) => {
            setWhereFilter(e.target.value as "" | ClientPipelineWhere);
            setPage(1);
          }}
          aria-label="Where they are"
          className={selectClassName}
        >
          <option value="">Where they are</option>
          {(Object.keys(CLIENT_PIPELINE_WHERE_LABELS) as ClientPipelineWhere[]).map(
            (key) => (
              <option key={key} value={key}>
                {CLIENT_PIPELINE_WHERE_LABELS[key]}
              </option>
            )
          )}
        </select>
        <select
          value={serviceFilter}
          onChange={(e) => {
            setServiceFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by service"
          className={selectClassName}
        >
          <option value="">All services</option>
          {serviceOptions.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          value={stageFilter}
          onChange={(e) => {
            setStageFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by stage"
          className={selectClassName}
        >
          <option value="">All stages</option>
          {stageOptions.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {showArchivedToggle ? (
          <Suspense fallback={null}>
            <ViewArchivedToggle />
          </Suspense>
        ) : null}
        <p className="text-xs text-brand-black/55">
          {totalCount} client{totalCount === 1 ? "" : "s"}
          {filtersActive
            ? " matching filters"
            : includeArchived
              ? " (active + closed/archived)"
              : ""}{" "}
          · view-only
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase tracking-wide text-brand-black/55">
            <tr>
              <SortableHeader
                label="Client"
                sortKey="client"
                activeKey={sortKey}
                activeDir={sortDir}
                onToggle={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Status</th>
              <SortableHeader
                label="Office"
                sortKey="office"
                activeKey={sortKey}
                activeDir={sortDir}
                onToggle={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Current Service</th>
              <th className="px-3 py-2 font-medium">Current Stage</th>
              <th className="px-3 py-2 font-medium">Where</th>
              <SortableHeader
                label="Employment Specialist"
                sortKey="specialist"
                activeKey={sortKey}
                activeDir={sortDir}
                onToggle={toggleSort}
              />
              <SortableHeader
                label="Counselor"
                sortKey="counselor"
                activeKey={sortKey}
                activeDir={sortDir}
                onToggle={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Supervisor</th>
            </tr>
          </thead>
          <tbody>
            {pageItems.map((row) => {
              const archived = isRemovedFromEsCaseload(row.archivedAt);
              return (
                <tr key={row.clientId} className="border-b border-neutral-100">
                  <td className="px-3 py-2">
                    <Link
                      href={`/dashboard/clients/${row.clientId}`}
                      className="font-medium text-brand-green underline-offset-2 hover:underline"
                    >
                      {row.clientName}
                    </Link>
                    {row.contactEmail ? (
                      <p className="text-xs text-brand-black/55">{row.contactEmail}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    {archived ? (
                      <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-xs font-semibold text-brand-black/80">
                        Closed / Archived
                      </span>
                    ) : (
                      <span className="text-brand-black/85">Active</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.officeName ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.serviceName ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.stageTitle ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {CLIENT_PIPELINE_WHERE_LABELS[row.whereKey]}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.assignedEsName ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.counselorName ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.supervisorName ?? "—"}
                  </td>
                </tr>
              );
            })}
            {pageItems.length === 0 ? (
              <tr>
                <td
                  colSpan={9}
                  className="px-3 py-8 text-center text-brand-black/55"
                >
                  {filtersActive
                    ? "No clients match those filters."
                    : includeArchived
                      ? "No clients found."
                      : "No active clients found. Turn on “View archived clients” to see Closed/Archived."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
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
  );
}
