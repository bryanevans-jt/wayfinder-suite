"use client";

import { friendlyClientError } from "@wayfinder/supabase/error-log";
import {
  archiveWarningMessage,
  isTerminalStageTitle,
} from "@wayfinder/supabase/client-archive";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";

export type MilestoneOption = { id: string; title: string; order_index: number };

type ClientStageFormProps = {
  clientId: string;
  milestones: MilestoneOption[];
  currentStageId: string | null;
};

export function ClientStageForm({
  clientId,
  milestones,
  currentStageId,
}: ClientStageFormProps) {
  const router = useRouter();
  const [value, setValue] = useState(currentStageId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setValue(currentStageId ?? "");
  }, [currentStageId]);

  const milestoneOptions = useMemo(() => {
    if (value && !milestones.some((m) => m.id === value)) {
      return [{ id: value, title: "Current stage", order_index: -1 }, ...milestones];
    }
    return milestones;
  }, [milestones, value]);

  function save() {
    setError(null);
    if (!value) {
      setError("Select a stage");
      return;
    }
    const selected = milestones.find((m) => m.id === value);
    if (selected && isTerminalStageTitle(selected.title)) {
      const ok = window.confirm(
        `Change this client to “${selected.title}”?\n\n` +
          `${archiveWarningMessage(null)}\n\n` +
          "You can restore them later from Activity Logs (or View archived) if this was a mistake."
      );
      if (!ok) return;
    }
    startTransition(async () => {
      try {
        // POST under /api/clients so vocational directors clear the mutation
        // allow-list without exposing other client-page server actions.
        const res = await fetch(`/api/clients/${encodeURIComponent(clientId)}/stage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ milestoneId: value }),
        });
        const payload = (await res.json().catch(() => null)) as
          | { ok?: boolean; error?: string }
          | null;
        if (!res.ok || !payload?.ok) {
          throw new Error(payload?.error ?? "We could not save this stage.");
        }
        router.refresh();
      } catch (e) {
        setError(friendlyClientError(e));
      }
    });
  }

  const selectedTitle = milestones.find((m) => m.id === value)?.title ?? "";
  const terminalSelected = isTerminalStageTitle(selectedTitle);

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-brand-black/60">
        Current stage
      </h2>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label className="block text-sm font-medium text-brand-black" htmlFor="stage-select">
            Milestone
          </label>
          <select
            id="stage-select"
            className="mt-1 w-full max-w-md rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-brand-black outline-none ring-brand-green focus:ring-2"
            value={value}
            onChange={(ev) => setValue(ev.target.value)}
          >
            <option value="">Select a milestone</option>
            {milestoneOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white hover:bg-brand-green/90 disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save stage"}
        </button>
      </div>
      {terminalSelected ? (
        <p className="mt-2 text-sm text-amber-900/90">
          Closing or dismissing removes this client from your active caseload now and
          archives them after 24 hours.
        </p>
      ) : null}
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
