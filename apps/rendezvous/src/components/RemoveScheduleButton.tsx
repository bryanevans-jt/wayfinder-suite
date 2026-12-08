"use client";

import { useState } from "react";

type Props = {
  scheduleId: string;
  displayName: string;
};

export function RemoveScheduleButton({ scheduleId, displayName }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/schedules", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: scheduleId }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Remove failed");
        setBusy(false);
        return;
      }
      window.location.reload();
    } catch {
      setError("Remove failed");
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        className="rv-btn-secondary text-sm"
        onClick={() => setConfirming(true)}
      >
        Remove From Rendezvous
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-2xl border border-red-200 bg-red-50/80 px-4 py-3">
      <p className="text-sm text-red-950">
        Remove <strong>{displayName}</strong> from Rendezvous? Past bookings stay
        preserved. Their booking page will no longer be available.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          disabled={busy}
          onClick={() => void remove()}
        >
          {busy ? "Removing…" : "Confirm Remove"}
        </button>
        <button
          type="button"
          className="rv-btn-secondary text-sm"
          disabled={busy}
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
        >
          Cancel
        </button>
      </div>
      {error ? <p className="text-sm text-red-800">{error}</p> : null}
    </div>
  );
}
