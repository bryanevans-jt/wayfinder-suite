"use client";

import { useCallback, useEffect, useState } from "react";

/** Local YYYY-MM for month inputs (matches prior Assignments panel default). */
function currentLocalMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

type Staff = { id: string; full_name: string | null; role: string };

type RosterSchool = {
  schoolId: string;
  schoolName: string;
  primaryUserId: string | null;
  instructorNames: string[];
};

type ClassSetupRow = {
  id: string;
  school_name: string;
  district_number: string | null;
  regional_supervisor_name: string | null;
  transition_specialist_name: string | null;
  school_id: string | null;
};

function roleLabel(role: string): string {
  if (role === "transition_specialist") return "TS";
  if (role === "instructor") return "Instructor";
  if (role === "supervisor") return "Supervisor";
  return role;
}

export function PreEtsAssignmentsPanel() {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [rosterSchools, setRosterSchools] = useState<RosterSchool[]>([]);
  const [month, setMonth] = useState(() => currentLocalMonthKey());
  const [draftPrimaryBySchool, setDraftPrimaryBySchool] = useState<Record<string, string>>({});
  const [savingSchoolId, setSavingSchoolId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [classSetupRows, setClassSetupRows] = useState<ClassSetupRow[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMonth, setSyncMonth] = useState(() => currentLocalMonthKey());

  const load = useCallback(async () => {
    setLoadError(null);
    const [staffRes, rosterRes, setupRes] = await Promise.all([
      fetch("/api/pre-ets/instructors"),
      fetch(`/api/pre-ets/staff-assignments?month=${encodeURIComponent(month)}`),
      fetch("/api/pre-ets/setup"),
    ]);
    const staffData = (await staffRes.json()) as { staff?: Staff[]; error?: string };
    const rosterData = (await rosterRes.json()) as {
      schools?: RosterSchool[];
      error?: string;
    };
    const setupData = (await setupRes.json()) as {
      rows?: ClassSetupRow[];
      schemaReady?: boolean;
      schemaMessage?: string | null;
      error?: string;
    };
    const errors: string[] = [];
    if (staffRes.ok) setStaff(staffData.staff ?? []);
    else errors.push(staffData.error ?? "Could not load staff list.");
    if (rosterRes.ok) {
      const schools = rosterData.schools ?? [];
      setRosterSchools(schools);
      const drafts: Record<string, string> = {};
      for (const school of schools) {
        drafts[school.schoolId] = school.primaryUserId ?? "";
      }
      setDraftPrimaryBySchool(drafts);
    } else {
      errors.push(rosterData.error ?? "Could not load roster schools for this month.");
    }
    if (setupRes.ok) {
      setClassSetupRows(setupData.rows ?? []);
      if (setupData.schemaReady === false && setupData.schemaMessage) {
        errors.push(setupData.schemaMessage);
      }
    } else if (setupRes.status !== 403) {
      errors.push(setupData.error ?? "Could not load class setup rows.");
    }
    if (errors.length) setLoadError(errors.join(" "));
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  async function savePrimary(schoolId: string, userId: string) {
    setSavingSchoolId(schoolId);
    setMessage(null);
    const res = await fetch("/api/pre-ets/staff-assignments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schoolId, userId: userId || null, setPrimary: true }),
    });
    const data = (await res.json()) as { error?: string };
    setSavingSchoolId(null);
    if (!res.ok) {
      setMessage(data.error ?? "Could not save assignment.");
      void load();
      return;
    }
    setMessage(userId ? "Instructor assignment saved." : "Instructor assignment cleared.");
    void load();
  }

  async function syncFromWorksheetInstructors() {
    setSyncBusy(true);
    setMessage(null);
    const res = await fetch("/api/pre-ets/instructors/sync-assignments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serviceMonth: syncMonth }),
    });
    const data = (await res.json()) as {
      processed?: number;
      schoolsUpdated?: number;
      namesIgnored?: number;
      error?: string;
    };
    setSyncBusy(false);
    if (!res.ok) {
      setMessage(data.error ?? "Assignment sync failed.");
      void load();
      return;
    }
    setMessage(
      `Updated primary assignments for ${data.schoolsUpdated ?? 0} school(s) from spreadsheet instructor names (${data.processed ?? 0} group row(s) scanned; ${data.namesIgnored ?? 0} name(s) skipped with no Transition Specialist / Instructor profile).`
    );
    void load();
  }

  async function syncFromClassSetup() {
    setSyncBusy(true);
    setMessage(null);
    const res = await fetch("/api/pre-ets/setup/apply-assignments", { method: "POST" });
    const data = (await res.json()) as {
      applied?: number;
      schoolsLinked?: number;
      error?: string;
    };
    setSyncBusy(false);
    setMessage(
      res.ok
        ? `Linked ${data.schoolsLinked ?? 0} school(s) and synced ${data.applied ?? 0} staff assignment(s) from class setup.`
        : data.error ?? "Sync failed."
    );
    void load();
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-brand-black">Staff school assignments</h2>
        <p className="mt-1 text-sm text-brand-black/65">
          Assign a Transition Specialist, Instructor, or Supervisor to each school with a roster
          this month. Search and instructor school scoping use this mapping.
        </p>
      </div>

      {classSetupRows.length > 0 ? (
        <div className="space-y-3 rounded-xl border border-neutral-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-brand-black">Class setup ({classSetupRows.length} rows)</h3>
            <button
              type="button"
              disabled={syncBusy}
              className="rounded-lg bg-brand-green px-3 py-1.5 text-sm font-semibold text-white"
              onClick={() => void syncFromClassSetup()}
            >
              {syncBusy ? "Syncing…" : "Sync from class setup"}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="text-brand-black/60">
                <tr>
                  <th className="px-2 py-1">School</th>
                  <th className="px-2 py-1">District</th>
                  <th className="px-2 py-1">Supervisor</th>
                  <th className="px-2 py-1">Transition Specialist</th>
                  <th className="px-2 py-1">Linked</th>
                </tr>
              </thead>
              <tbody>
                {classSetupRows.map((row) => (
                  <tr key={row.id} className="border-t border-neutral-100">
                    <td className="px-2 py-1">{row.school_name}</td>
                    <td className="px-2 py-1">{row.district_number ?? "—"}</td>
                    <td className="px-2 py-1">{row.regional_supervisor_name ?? "—"}</td>
                    <td className="px-2 py-1">{row.transition_specialist_name ?? "—"}</td>
                    <td className="px-2 py-1">{row.school_id ? "Yes" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          {loadError}
        </div>
      ) : null}

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm">
        <label className="block">
          <span className="font-medium">Service month</span>
          <input
            type="month"
            className="mt-1 block rounded-lg border border-neutral-300 px-2 py-1.5"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </label>
        <p className="max-w-xl text-xs text-brand-black/65">
          Lists every school with an authorization/roster for the selected month, including schools
          with no instructor yet. Leave the picker blank until you choose someone.
        </p>
      </div>

      {message ? <p className="text-sm text-brand-black/70">{message}</p> : null}

      <div className="overflow-x-auto rounded-xl border border-neutral-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-neutral-50 text-brand-black/70">
            <tr>
              <th className="px-3 py-2">School</th>
              <th className="px-3 py-2">Assigned instructor</th>
            </tr>
          </thead>
          <tbody>
            {rosterSchools.length === 0 ? (
              <tr>
                <td colSpan={2} className="px-3 py-6 text-center text-brand-black/55">
                  No schools with a roster for {month}. Import or commit authorizations for this
                  month first.
                </td>
              </tr>
            ) : (
              rosterSchools.map((school) => {
                const draft = draftPrimaryBySchool[school.schoolId] ?? "";
                const dirty = draft !== (school.primaryUserId ?? "");
                return (
                  <tr key={school.schoolId} className="border-t border-neutral-100">
                    <td className="px-3 py-2 align-middle">
                      <div className="font-medium text-brand-black">{school.schoolName}</div>
                      {school.instructorNames.length > 0 ? (
                        <div className="text-xs text-brand-black/55">
                          Current mapping: {school.instructorNames.join(", ")}
                        </div>
                      ) : (
                        <div className="text-xs text-brand-black/45">No instructor assigned</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          className="min-w-[16rem] rounded-lg border border-neutral-300 px-2 py-1.5"
                          value={draft}
                          disabled={savingSchoolId === school.schoolId}
                          onChange={(e) =>
                            setDraftPrimaryBySchool((prev) => ({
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
                        <button
                          type="button"
                          disabled={!dirty || savingSchoolId === school.schoolId}
                          className="rounded-lg bg-brand-green px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                          onClick={() => void savePrimary(school.schoolId, draft)}
                        >
                          {savingSchoolId === school.schoolId ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm">
        <label className="block">
          <span className="font-medium">Update from spreadsheet</span>
          <input
            type="month"
            className="mt-1 block rounded-lg border border-neutral-300 px-2 py-1.5"
            value={syncMonth}
            onChange={(e) => setSyncMonth(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={syncBusy}
          className="rounded-lg border border-brand-green bg-white px-3 py-2 text-sm font-semibold text-brand-green"
          onClick={() => void syncFromWorksheetInstructors()}
        >
          {syncBusy ? "Working…" : "Update assignments from spreadsheet"}
        </button>
        <p className="max-w-md text-xs text-brand-black/65">
          Sets each school&apos;s primary assignment from the instructor on committed worksheet
          rows. Names that are not an active Transition Specialist or Instructor profile are
          ignored.
        </p>
      </div>
    </section>
  );
}
