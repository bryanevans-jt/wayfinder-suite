"use client";

import { useEffect, useState } from "react";

export type NewSchoolForInstructorPrompt = {
  schoolId: string;
  schoolName: string;
};

type Staff = { id: string; full_name: string | null; role: string };

function roleLabel(role: string): string {
  if (role === "transition_specialist") return "TS";
  if (role === "instructor") return "Instructor";
  if (role === "supervisor") return "Supervisor";
  return role;
}

/**
 * After spreadsheet commit creates schools that did not exist before, prompt the
 * uploader to set each school's Assignments-tab instructor (same picker rules).
 * Blank = unassigned. Saves through POST /api/pre-ets/staff-assignments.
 */
export function PreEtsNewSchoolInstructorsPrompt(props: {
  schools: NewSchoolForInstructorPrompt[];
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [draftBySchool, setDraftBySchool] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch("/api/pre-ets/instructors");
      const data = (await res.json()) as { staff?: Staff[]; error?: string };
      if (cancelled) return;
      if (!res.ok) {
        setLoadError(data.error ?? "Could not load instructor list.");
        return;
      }
      setStaff(data.staff ?? []);
      const drafts: Record<string, string> = {};
      for (const school of props.schools) {
        drafts[school.schoolId] = "";
      }
      setDraftBySchool(drafts);
    })();
    return () => {
      cancelled = true;
    };
  }, [props.schools]);

  async function saveAll() {
    setBusy(true);
    setMessage(null);
    try {
      for (const school of props.schools) {
        const userId = (draftBySchool[school.schoolId] ?? "").trim();
        const res = await fetch("/api/pre-ets/staff-assignments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            schoolId: school.schoolId,
            userId: userId || null,
            setPrimary: true,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setMessage(data.error ?? `Could not save assignment for ${school.schoolName}.`);
          setBusy(false);
          return;
        }
      }
      setMessage("Instructor assignments saved.");
      props.onSaved?.();
      props.onClose();
    } catch {
      setMessage("Could not save instructor assignments.");
    } finally {
      setBusy(false);
    }
  }

  if (props.schools.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-school-instructors-title"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-lg">
        <h2 id="new-school-instructors-title" className="text-lg font-semibold text-brand-black">
          Assign instructors for new schools
        </h2>
        <p className="mt-1 text-sm text-brand-black/65">
          This upload created {props.schools.length} new school
          {props.schools.length === 1 ? "" : "s"}. Choose an instructor using the same list as the
          Assignments tab, or leave blank for Unassigned.
        </p>

        {loadError ? (
          <p className="mt-3 text-sm text-red-800">{loadError}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {props.schools.map((school) => (
              <li key={school.schoolId} className="rounded-lg border border-neutral-200 p-3">
                <div className="text-sm font-medium text-brand-black">{school.schoolName}</div>
                <select
                  className="mt-2 w-full rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
                  value={draftBySchool[school.schoolId] ?? ""}
                  disabled={busy}
                  onChange={(e) =>
                    setDraftBySchool((prev) => ({
                      ...prev,
                      [school.schoolId]: e.target.value,
                    }))
                  }
                >
                  <option value="">Unassigned</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name ?? s.id.slice(0, 8)} ({roleLabel(s.role)})
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}

        {message ? <p className="mt-3 text-sm text-brand-black/70">{message}</p> : null}

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium"
            disabled={busy}
            onClick={() => props.onClose()}
          >
            Skip for now
          </button>
          <button
            type="button"
            className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
            disabled={busy || Boolean(loadError)}
            onClick={() => void saveAll()}
          >
            {busy ? "Saving…" : "Save assignments"}
          </button>
        </div>
      </div>
    </div>
  );
}
