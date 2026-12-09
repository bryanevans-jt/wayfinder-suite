"use client";

import { friendlyClientError, USER_FACING_SYSTEM_ERROR } from "@wayfinder/supabase/error-log";
import { useRouter } from "next/navigation";
import { useState } from "react";

type LinkedPrior = {
  id: string;
  fullName: string | null;
} | null;

type Candidate = {
  id: string;
  fullName: string | null;
  contactEmail: string | null;
  dateOfBirth: string | null;
  archivedAt: string | null;
  outcomeLabel: string | null;
  createdAt: string | null;
};

type Props = {
  clientId: string;
  linkedPrior: LinkedPrior;
  canWrite: boolean;
};

export function ClientPriorEnrollmentPanel({ clientId, linkedPrior, canWrite }: Props) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function search() {
    const q = query.trim();
    if (q.length < 2) {
      setCandidates([]);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(clientId)}/prior-enrollment?q=${encodeURIComponent(q)}`
      );
      const data = (await res.json()) as { candidates?: Candidate[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      setCandidates(data.candidates ?? []);
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setSearching(false);
    }
  }

  async function setPrior(priorClientId: string | null) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(clientId)}/prior-enrollment`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priorClientId }),
        }
      );
      const data = (await res.json()) as { error?: string; priorClientId?: string | null };
      if (!res.ok) throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      setMessage(
        priorClientId
          ? "Earlier enrollment linked. Archived record stays archived."
          : "Earlier enrollment link cleared."
      );
      setCandidates([]);
      setQuery("");
      router.refresh();
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!canWrite && !linkedPrior) return null;

  return (
    <section className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
      <div>
        <h3 className="text-sm font-semibold text-brand-black">Earlier enrollment link</h3>
        <p className="mt-1 text-xs text-brand-black/60">
          Points this client at an archived (or closed) enrollment so Earlier enrollment notes can
          show that history. Does not reactivate the earlier record or merge rows.
        </p>
      </div>

      {linkedPrior ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm">
          <span>
            Linked to{" "}
            <span className="font-medium">{linkedPrior.fullName || linkedPrior.id}</span>
          </span>
          {canWrite ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void setPrior(null)}
              className="text-xs font-semibold text-brand-black/70 hover:underline disabled:opacity-50"
            >
              Clear link
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-brand-black/60">No earlier enrollment linked yet.</p>
      )}

      {canWrite ? (
        <div className="space-y-2 border-t border-neutral-100 pt-3">
          <label className="block text-sm">
            <span className="font-medium text-brand-black/80">Find earlier enrollment</span>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void search();
                  }
                }}
                placeholder="Name or email…"
                disabled={busy}
                className="min-w-[12rem] flex-1 rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={busy || searching || query.trim().length < 2}
                onClick={() => void search()}
                className="rounded-lg border border-neutral-200 px-3 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50"
              >
                {searching ? "Searching…" : "Search"}
              </button>
            </div>
          </label>
          {candidates.length > 0 ? (
            <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-100">
              {candidates.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <span>
                    {c.fullName || c.id}
                    {c.outcomeLabel ? ` · ${c.outcomeLabel}` : ""}
                    {c.archivedAt ? " · archived" : ""}
                    {c.contactEmail ? (
                      <span className="block text-xs text-brand-black/55">{c.contactEmail}</span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void setPrior(c.id)}
                    className="rounded border border-brand-green/40 bg-white px-2 py-0.5 text-xs font-medium text-brand-green hover:bg-brand-green/10 disabled:opacity-50"
                  >
                    Link to earlier enrollment
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {error}
        </p>
      ) : null}
      {message ? <p className="text-sm font-medium text-brand-green">{message}</p> : null}
    </section>
  );
}
