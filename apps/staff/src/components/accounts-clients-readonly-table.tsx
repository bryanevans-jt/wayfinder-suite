"use client";

import {
  ClientListPaginationControls,
  useClientListPagination,
} from "@/components/client-list-pagination";
import { ViewArchivedToggle } from "@/components/view-archived-toggle";
import {
  collectAccountsClientFilterOptions,
  filterAccountsClientListRows,
  sortAccountsClientListRows,
  type AccountsClientListRow,
  type AccountsClientListSortDir,
  type AccountsClientListSortKey,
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
  const [specialistFilter, setSpecialistFilter] = useState("");
  const [counselorFilter, setCounselorFilter] = useState("");
  const [districtFilter, setDistrictFilter] = useState("");
  const [sortKey, setSortKey] = useState<AccountsClientListSortKey>("client");
  const [sortDir, setSortDir] = useState<AccountsClientListSortDir>("asc");

  const specialistOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "assignedEsName"),
    [rows]
  );
  const counselorOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "counselorName"),
    [rows]
  );
  const districtOptions = useMemo(
    () => collectAccountsClientFilterOptions(rows, "districtLabel"),
    [rows]
  );

  const filtered = useMemo(
    () =>
      filterAccountsClientListRows(rows, query, {
        specialist: specialistFilter,
        counselor: counselorFilter,
        district: districtFilter,
      }),
    [rows, query, specialistFilter, counselorFilter, districtFilter]
  );
  const sorted = useMemo(
    () => sortAccountsClientListRows(filtered, sortKey, sortDir),
    [filtered, sortKey, sortDir]
  );
  const { pageSize, setPageSize, page, setPage, totalPages, pageItems, totalCount } =
    useClientListPagination(sorted);

  const filtersActive =
    Boolean(query.trim()) ||
    Boolean(specialistFilter) ||
    Boolean(counselorFilter) ||
    Boolean(districtFilter);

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
    "mt-1 block w-56 max-w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-brand-black/80">
          Search
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Client, specialist, counselor, district…"
            className="mt-1 block w-72 max-w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm text-brand-black/80">
          Employment Specialist
          <select
            value={specialistFilter}
            onChange={(e) => {
              setSpecialistFilter(e.target.value);
              setPage(1);
            }}
            className={selectClassName}
          >
            <option value="">All Employment Specialists</option>
            {specialistOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-brand-black/80">
          Counselor
          <select
            value={counselorFilter}
            onChange={(e) => {
              setCounselorFilter(e.target.value);
              setPage(1);
            }}
            className={selectClassName}
          >
            <option value="">All counselors</option>
            {counselorOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-brand-black/80">
          District
          <select
            value={districtFilter}
            onChange={(e) => {
              setDistrictFilter(e.target.value);
              setPage(1);
            }}
            className={selectClassName}
          >
            <option value="">All districts</option>
            {districtOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {showArchivedToggle ? (
          <div className="pb-2">
            <Suspense fallback={null}>
              <ViewArchivedToggle />
            </Suspense>
          </div>
        ) : null}
        <p className="pb-2 text-xs text-brand-black/55">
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
              <th className="px-3 py-2 font-medium">Current Service</th>
              <th className="px-3 py-2 font-medium">Current Stage</th>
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
              <SortableHeader
                label="District"
                sortKey="district"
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
                    {row.serviceName ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.stageTitle ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.assignedEsName ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.counselorName ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-brand-black/85">
                    {row.districtLabel ?? "—"}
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
                  colSpan={8}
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
