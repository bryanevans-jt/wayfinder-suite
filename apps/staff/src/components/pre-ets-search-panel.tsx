"use client";

import {
  isPreEtsServiceMonthFilterOmitted,
  parsePreEtsServiceMonthFilter,
} from "@/lib/pre-ets-service-month";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type StudentSearchResult = {
  kind: "student";
  id: string;
  full_name: string | null;
  participant_id: string | null;
  school_name?: string | null;
  group_name?: string | null;
  instructor_names?: string[];
  most_recent_authorization_id?: string;
  most_recent_service_month?: string | null;
};

type SearchResult = {
  kind: string;
  id: string;
  [key: string]: unknown;
};

const DEBOUNCE_MS = 300;

function serviceMonthInputValue(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.slice(0, 7);
}

export function PreEtsSearchPanel() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [monthInput, setMonthInput] = useState("");
  const [monthFilter, setMonthFilter] = useState("");
  const [monthError, setMonthError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const requestSeq = useRef(0);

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
    setMonthError(parsed.error);
  }

  async function runSearch(opts: { q: string; month: string; monthDisplay: string }) {
    const seq = ++requestSeq.current;
    setSearchError(null);
    setSearching(true);

    try {
      if (!isPreEtsServiceMonthFilterOmitted(opts.monthDisplay)) {
        const parsed = parsePreEtsServiceMonthFilter(opts.monthDisplay);
        if (!parsed.ok) {
          if (seq === requestSeq.current) {
            setMonthError(parsed.error);
            setSearchError(parsed.error);
            setResults([]);
            setHasSearched(true);
          }
          return;
        }
        const res = await fetch(
          `/api/pre-ets/search?type=month&month=${encodeURIComponent(parsed.inputMonth)}`
        );
        const data = (await res.json()) as { results?: SearchResult[]; error?: string };
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          setSearchError(data.error ?? "Search failed.");
          setResults([]);
          setHasSearched(true);
          return;
        }
        setResults(data.results ?? []);
        setHasSearched(true);
        return;
      }

      const q = opts.q.trim();
      if (!q) {
        if (seq === requestSeq.current) {
          setResults([]);
          setHasSearched(false);
        }
        return;
      }

      const res = await fetch(`/api/pre-ets/search?q=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { results?: SearchResult[]; error?: string };
      if (seq !== requestSeq.current) return;
      if (!res.ok) {
        setSearchError(data.error ?? "Search failed.");
        setResults([]);
        setHasSearched(true);
        return;
      }
      setResults(data.results ?? []);
      setHasSearched(true);
    } finally {
      if (seq === requestSeq.current) setSearching(false);
    }
  }

  useEffect(() => {
    const q = query.trim();
    const monthBrowse = !isPreEtsServiceMonthFilterOmitted(monthInput);
    if (!q && !monthBrowse) {
      setResults([]);
      setHasSearched(false);
      setSearchError(null);
      return;
    }
    if (monthBrowse && monthError) return;

    const handle = window.setTimeout(() => {
      void runSearch({ q: query, month: monthFilter, monthDisplay: monthInput });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [query, monthFilter, monthInput, monthError]);

  function openStudentRoster(row: StudentSearchResult) {
    const authId = row.most_recent_authorization_id;
    if (!authId) return;
    const params = new URLSearchParams();
    params.set("tab", "authorizations");
    params.set("authorizationId", authId);
    const month = serviceMonthInputValue(row.most_recent_service_month);
    if (month) params.set("month", month);
    router.push(`/dashboard/pre-ets?${params.toString()}`);
  }

  const studentResults = results.filter((r): r is StudentSearchResult => r.kind === "student");
  const otherResults = results.filter((r) => r.kind !== "student");

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-brand-black">Search</h2>
        <p className="mt-1 text-sm text-brand-black/65">
          Find students by name or PID (scoped to Pre-ETS records you can already access). Click a
          student name to open their most recent roster. You can also search schools, authorization
          numbers, or browse by month.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          className="min-w-[200px] flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          placeholder="Student name or PID"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              void runSearch({ q: query, month: monthFilter, monthDisplay: monthInput });
            }
          }}
        />
        <input
          type="month"
          className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          value={monthInput}
          onChange={(e) => onMonthInputChange(e.target.value)}
        />
        <button
          type="button"
          className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white"
          onClick={() =>
            void runSearch({ q: query, month: monthFilter, monthDisplay: monthInput })
          }
        >
          Search
        </button>
      </div>
      {monthError ? <p className="text-sm text-red-700">{monthError}</p> : null}
      {searchError ? <p className="text-sm text-red-700">{searchError}</p> : null}
      {monthFilter && !monthError ? (
        <p className="text-xs text-brand-black/55">Browsing month {monthFilter}</p>
      ) : null}
      {searching ? <p className="text-sm text-brand-black/55">Searching…</p> : null}

      {!searching && hasSearched && results.length === 0 ? (
        <p className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-4 text-sm text-brand-black/65">
          No matching students or records in your Pre-ETS scope.
        </p>
      ) : null}

      {!hasSearched && !query.trim() && isPreEtsServiceMonthFilterOmitted(monthInput) ? (
        <p className="text-sm text-brand-black/55">
          Start typing a student name or PID to search.
        </p>
      ) : null}

      {studentResults.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-neutral-50 text-brand-black/70">
              <tr>
                <th className="px-3 py-2">Student</th>
                <th className="px-3 py-2">PID</th>
                <th className="px-3 py-2">School</th>
                <th className="px-3 py-2">Group</th>
                <th className="px-3 py-2">Instructor(s)</th>
              </tr>
            </thead>
            <tbody>
              {studentResults.map((row) => (
                <tr key={row.id} className="border-t border-neutral-100">
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      className="font-semibold text-brand-green hover:underline"
                      onClick={() => openStudentRoster(row)}
                    >
                      {row.full_name ?? "Student"}
                    </button>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{row.participant_id ?? "—"}</td>
                  <td className="px-3 py-2">{row.school_name ?? "—"}</td>
                  <td className="px-3 py-2">{row.group_name ?? "—"}</td>
                  <td className="px-3 py-2">
                    {(row.instructor_names ?? []).length > 0
                      ? (row.instructor_names ?? []).join(", ")
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {otherResults.length > 0 ? (
        <ul className="space-y-2">
          {otherResults.map((r) => (
            <li key={`${r.kind}-${r.id}`}>
              <div className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-left text-sm">
                <span className="mr-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs uppercase">
                  {r.kind}
                </span>
                {r.kind === "school"
                  ? (r.name as string)
                  : r.kind === "authorization" || r.kind === "month_auth"
                    ? `Auth ${r.auth_number as string} · ${r.service_code as string}`
                    : JSON.stringify(r)}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
