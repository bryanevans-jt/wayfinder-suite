"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

export type DirectorCaseloadClient = {
  id: string;
  name: string;
  archived: boolean;
};

type Props = {
  clients: DirectorCaseloadClient[];
};

export function DirectorMyCaseload({ clients }: Props) {
  const [showArchived, setShowArchived] = useState(false);

  const visible = useMemo(() => {
    const rows = showArchived ? clients : clients.filter((c) => !c.archived);
    return [...rows].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [clients, showArchived]);

  const archivedCount = clients.filter((c) => c.archived).length;

  return (
    <section className="rounded-2xl border border-brand-green/20 bg-white px-5 py-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-brand-green">My caseload</h2>
          <p className="mt-1 text-sm text-brand-black/65">
            Clients assigned to you for direct casework. Archived clients are hidden by default.
          </p>
        </div>
        {archivedCount > 0 ? (
          <label className="flex items-center gap-2 text-sm text-brand-black/70">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="rounded border-neutral-300"
            />
            Show archived ({archivedCount})
          </label>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <p className="mt-4 text-sm text-brand-black/60">
          {clients.length === 0
            ? "No clients are assigned to you yet."
            : "No active assigned clients. Toggle Show archived to review closed cases."}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-brand-green/10">
          {visible.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
              <Link
                href={`/dashboard/clients/${c.id}`}
                className="font-medium text-brand-green hover:underline"
              >
                {c.name}
              </Link>
              {c.archived ? (
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-600">
                  Archived
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
