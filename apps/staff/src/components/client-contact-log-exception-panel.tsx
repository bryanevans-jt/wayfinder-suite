"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export type ContactLogExceptionListItem = {
  id: string;
  staffUserId: string;
  staffName: string;
  grantedAt: string;
  revokedAt: string | null;
  note: string | null;
  active: boolean;
};

type SpecialistOption = {
  id: string;
  name: string;
};

type Props = {
  clientId: string;
  assignedSpecialist: SpecialistOption | null;
  initialExceptions: ContactLogExceptionListItem[];
  canWrite: boolean;
  /** When true, an authorization already covers today so grants auto-expire. */
  authorizationCoversToday: boolean;
};

export function ClientContactLogExceptionPanel({
  clientId,
  assignedSpecialist,
  initialExceptions,
  canWrite,
  authorizationCoversToday,
}: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const active = initialExceptions.find((e) => e.active && !e.revokedAt) ?? null;

  async function grant(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || !assignedSpecialist) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/clients/${clientId}/contact-log-exceptions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffUserId: assignedSpecialist.id,
          note: note.trim() || null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not grant exception");
      setNote("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not grant exception");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(exceptionId: string) {
    if (!canWrite) return;
    if (!confirm("Revoke this contact log exception?")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/clients/${clientId}/contact-log-exceptions`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exceptionId }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not revoke exception");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke exception");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-brand-black">Contact log exception</h3>
      <p className="mt-1 text-xs text-brand-black/65">
        Allow the assigned specialist to log normal contact (with time) while authorization has
        ended. The grant stops applying once a new authorization covers today.
      </p>

      {authorizationCoversToday ? (
        <p className="mt-2 text-sm text-brand-black/75">
          An authorization covers today — exceptions are not needed and auto-expire.
        </p>
      ) : null}

      {active ? (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-950">
          <p>
            Active for <span className="font-medium">{active.staffName}</span>
            {active.note ? ` — ${active.note}` : ""}
          </p>
          {canWrite ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void revoke(active.id)}
              className="mt-2 text-sm font-medium text-emerald-900 underline disabled:opacity-50"
            >
              Revoke
            </button>
          ) : null}
        </div>
      ) : null}

      {canWrite && !active && !authorizationCoversToday ? (
        <form onSubmit={grant} className="mt-3 space-y-2">
          {!assignedSpecialist ? (
            <p className="text-sm text-amber-900">Assign a specialist before granting an exception.</p>
          ) : (
            <>
              <p className="text-sm text-brand-black">
                Grant to <span className="font-medium">{assignedSpecialist.name}</span>
              </p>
              <label className="block text-sm text-brand-black">
                Note (optional)
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  maxLength={500}
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-brand-black px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {busy ? "Saving…" : "Grant exception"}
              </button>
            </>
          )}
        </form>
      ) : null}

      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
