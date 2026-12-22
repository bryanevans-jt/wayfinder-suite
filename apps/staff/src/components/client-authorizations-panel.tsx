"use client";

import { displayServiceCatalogName } from "@wayfinder/branding";
import { isProfileAuthorizationSentinel } from "@wayfinder/supabase/authorization-completion";
import { friendlyClientError, USER_FACING_SYSTEM_ERROR } from "@wayfinder/supabase/error-log";
import { useRouter } from "next/navigation";
import { useState } from "react";

export type ClientAuthorizationListItem = {
  id: string;
  authorizationNumber: string | null;
  serviceName: string | null;
  startDate: string;
  endDate: string | null;
  authorizedHours: number | null;
  notes: string | null;
  completedAt?: string | null;
  completionSource?: "auto" | "manual" | null;
};

type ServiceOption = { id: string; name: string };

type Props = {
  clientId: string;
  defaultServiceId: string | null;
  serviceOptions: ServiceOption[];
  initialAuthorizations: ClientAuthorizationListItem[];
  canWrite: boolean;
  /** Accounts / admin tier — mark or undo service complete. */
  canManageCompletion?: boolean;
  /** Admin tier only — typo-fix end date (same as auth_user_is_admin_tier). */
  canCorrectEndDate?: boolean;
  /** Super Admin or Operations Specialist — correct authorization number in place (no new period). */
  canCorrectAuthorizationNumber?: boolean;
  /** Super Admin only — edit or clear authorized hours on an existing history row. */
  canCorrectAuthorizedHours?: boolean;
  /**
   * Super Admin only — create the first authorization when history is empty
   * (org view has no renew form via casework write).
   */
  canBootstrapAuthorization?: boolean;
  /**
   * Archived / pending-archive: hide renew form and point staff to Begin New Service.
   * Renewals never reactivate a closed enrollment.
   */
  showBeginNewServiceHint?: boolean;
};

function todayLocalYmd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function ClientAuthorizationsPanel({
  clientId,
  defaultServiceId,
  serviceOptions,
  initialAuthorizations,
  canWrite,
  canManageCompletion = false,
  canCorrectEndDate = false,
  canCorrectAuthorizationNumber = false,
  canCorrectAuthorizedHours = false,
  canBootstrapAuthorization = false,
  showBeginNewServiceHint = false,
}: Props) {
  const router = useRouter();
  const [authorizations, setAuthorizations] = useState(initialAuthorizations);
  const [authorizationNumber, setAuthorizationNumber] = useState("");
  const [serviceId, setServiceId] = useState(defaultServiceId ?? serviceOptions[0]?.id ?? "");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [authorizedHours, setAuthorizedHours] = useState("");
  const [notes, setNotes] = useState("");
  const [bootstrapAuthNumber, setBootstrapAuthNumber] = useState("");
  const [bootstrapStartDate, setBootstrapStartDate] = useState(todayLocalYmd);
  const [bootstrapEndDate, setBootstrapEndDate] = useState("");
  const [bootstrapHours, setBootstrapHours] = useState("");
  const [bootstrapBusy, setBootstrapBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [completionBusyId, setCompletionBusyId] = useState<string | null>(null);
  const [editingEndDateId, setEditingEndDateId] = useState<string | null>(null);
  const [editEndDateValue, setEditEndDateValue] = useState("");
  const [endDateBusyId, setEndDateBusyId] = useState<string | null>(null);
  const [editingAuthNumberId, setEditingAuthNumberId] = useState<string | null>(null);
  const [editAuthNumberValue, setEditAuthNumberValue] = useState("");
  const [authNumberBusyId, setAuthNumberBusyId] = useState<string | null>(null);
  const [editingAuthHoursId, setEditingAuthHoursId] = useState<string | null>(null);
  const [editAuthHoursValue, setEditAuthHoursValue] = useState("");
  const [authHoursBusyId, setAuthHoursBusyId] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    setBusy(true);
    setError(null);
    setWarning(null);
    setSaved(false);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(clientId)}/authorizations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorizationNumber,
          serviceId,
          startDate,
          endDate,
          authorizedHours,
          notes,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      }
      setSaved(true);
      setAuthorizationNumber("");
      setEndDate("");
      setAuthorizedHours("");
      setNotes("");
      router.refresh();
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitBootstrap(e: React.FormEvent) {
    e.preventDefault();
    if (!canBootstrapAuthorization || authorizations.length > 0) return;
    if (!bootstrapAuthNumber.trim()) {
      setError("Authorization number is required.");
      return;
    }
    if (!defaultServiceId && !serviceId) {
      setError("This client has no current service — assign a service before adding authorization.");
      return;
    }
    setBootstrapBusy(true);
    setError(null);
    setWarning(null);
    setSaved(false);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(clientId)}/authorizations/bootstrap`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            authorizationNumber: bootstrapAuthNumber,
            serviceId: defaultServiceId ?? serviceId,
            startDate: bootstrapStartDate || todayLocalYmd(),
            endDate: bootstrapEndDate,
            authorizedHours: bootstrapHours,
          }),
        }
      );
      const data = (await res.json()) as {
        error?: string;
        id?: string;
        authorizationNumber?: string;
        startDate?: string;
        endDate?: string | null;
        authorizedHours?: number | null;
        duplicateWarning?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      }
      const serviceName =
        serviceOptions.find((s) => s.id === (defaultServiceId ?? serviceId))?.name ?? null;
      setAuthorizations([
        {
          id: data.id ?? "new",
          authorizationNumber: data.authorizationNumber ?? bootstrapAuthNumber.trim(),
          serviceName,
          startDate: data.startDate ?? bootstrapStartDate,
          endDate: data.endDate ?? (bootstrapEndDate || null),
          authorizedHours:
            data.authorizedHours ??
            (bootstrapHours.trim() ? Number(bootstrapHours) : null),
          notes: null,
        },
      ]);
      setBootstrapAuthNumber("");
      setBootstrapEndDate("");
      setBootstrapHours("");
      setSaved(true);
      if (data.duplicateWarning) {
        setWarning(data.duplicateWarning);
      }
      router.refresh();
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setBootstrapBusy(false);
    }
  }

  const hasRealAuthorizationHistory = authorizations.some(
    (a) => !isProfileAuthorizationSentinel(a.id)
  );
  const showBootstrapForm =
    canBootstrapAuthorization && !hasRealAuthorizationHistory && !showBeginNewServiceHint;

  async function setCompletion(authId: string, action: "complete" | "undo") {
    if (!canManageCompletion) return;
    setCompletionBusyId(authId);
    setError(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(clientId)}/authorizations/${encodeURIComponent(authId)}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        }
      );
      const data = (await res.json()) as { error?: string; migrationRequired?: boolean };
      if (!res.ok) {
        throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      }
      setAuthorizations((prev) =>
        prev.map((a) =>
          a.id === authId
            ? {
                ...a,
                completedAt: action === "complete" ? new Date().toISOString() : null,
                completionSource: action === "complete" ? "manual" : null,
              }
            : a
        )
      );
      router.refresh();
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setCompletionBusyId(null);
    }
  }

  function beginEditEndDate(a: ClientAuthorizationListItem) {
    setError(null);
    setWarning(null);
    setEditingAuthNumberId(null);
    setEditingAuthHoursId(null);
    setEditingEndDateId(a.id);
    setEditEndDateValue((a.endDate ?? "").toString().slice(0, 10));
  }

  function beginEditAuthNumber(a: ClientAuthorizationListItem) {
    setError(null);
    setWarning(null);
    setEditingEndDateId(null);
    setEditingAuthHoursId(null);
    setEditingAuthNumberId(a.id);
    setEditAuthNumberValue(a.authorizationNumber?.trim() ?? "");
  }

  function beginEditAuthHours(a: ClientAuthorizationListItem) {
    setError(null);
    setWarning(null);
    setEditingEndDateId(null);
    setEditingAuthNumberId(null);
    setEditingAuthHoursId(a.id);
    setEditAuthHoursValue(a.authorizedHours == null ? "" : String(a.authorizedHours));
  }

  async function saveEndDate(authId: string, startDateYmd: string) {
    if (!canCorrectEndDate) return;
    const next = editEndDateValue.trim();
    if (!next) {
      setError("Authorization end date is required.");
      return;
    }
    if (next < startDateYmd.slice(0, 10)) {
      setError("End date must be on or after the start date.");
      return;
    }
    const confirmed = window.confirm(
      "Only correct typos. A new or extended authorization must be added as a new authorization."
    );
    if (!confirmed) return;

    setEndDateBusyId(authId);
    setError(null);
    setWarning(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(clientId)}/authorizations/${encodeURIComponent(authId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endDate: next }),
        }
      );
      const data = (await res.json()) as {
        error?: string;
        id?: string;
        endDate?: string;
        clearedAutoCompletion?: boolean;
        createdFromProfile?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      }
      setAuthorizations((prev) =>
        prev.map((a) =>
          a.id === authId
            ? {
                ...a,
                id: data.id ?? a.id,
                endDate: data.endDate ?? next,
                notes: data.createdFromProfile ? null : a.notes,
                ...(data.clearedAutoCompletion
                  ? { completedAt: null, completionSource: null }
                  : {}),
              }
            : a
        )
      );
      setEditingEndDateId(null);
      router.refresh();
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setEndDateBusyId(null);
    }
  }

  async function saveAuthNumber(authId: string) {
    if (!canCorrectAuthorizationNumber) return;
    const next = editAuthNumberValue.trim();
    if (!next) {
      setError("Authorization number is required.");
      return;
    }
    const fromPlaceholder = isProfileAuthorizationSentinel(authId);
    const confirmed = window.confirm(
      fromPlaceholder
        ? "Save this authorization number and create the first authorization history row from the client profile? Dates and hours stay as on the profile unless you edit them separately."
        : "Correct the authorization number on this existing authorization only? Dates, hours, and status will not change."
    );
    if (!confirmed) return;

    setAuthNumberBusyId(authId);
    setError(null);
    setWarning(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(clientId)}/authorizations/${encodeURIComponent(authId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ authorizationNumber: next }),
        }
      );
      const data = (await res.json()) as {
        error?: string;
        id?: string;
        authorizationNumber?: string;
        duplicateWarning?: string;
        createdFromProfile?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      }
      setAuthorizations((prev) =>
        prev.map((a) =>
          a.id === authId
            ? {
                ...a,
                id: data.id ?? a.id,
                authorizationNumber: data.authorizationNumber ?? next,
                notes: data.createdFromProfile ? null : a.notes,
              }
            : a
        )
      );
      setEditingAuthNumberId(null);
      if (data.duplicateWarning) {
        setWarning(data.duplicateWarning);
      }
      router.refresh();
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setAuthNumberBusyId(null);
    }
  }

  async function saveAuthHours(authId: string) {
    if (!canCorrectAuthorizedHours) return;
    const trimmed = editAuthHoursValue.trim();
    if (trimmed !== "") {
      const n = Number(trimmed);
      if (!Number.isFinite(n)) {
        setError("Authorized hours must be a valid number.");
        return;
      }
      if (n < 0) {
        setError("Authorized hours cannot be negative.");
        return;
      }
    }
    const fromPlaceholder = isProfileAuthorizationSentinel(authId);
    const confirmed = window.confirm(
      fromPlaceholder
        ? trimmed === ""
          ? "Clear authorized hours and create the first authorization history row from the client profile? Leave blank to save no hours (not zero)."
          : "Save authorized hours and create the first authorization history row from the client profile? Authorization number and dates stay as on the profile unless you edit them separately."
        : trimmed === ""
          ? "Clear authorized hours on this existing authorization? Leave blank to save no hours (not zero)."
          : "Update authorized hours on this existing authorization only? Authorization number and dates will not change."
    );
    if (!confirmed) return;

    setAuthHoursBusyId(authId);
    setError(null);
    setWarning(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(clientId)}/authorizations/${encodeURIComponent(authId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // Empty string clears to null on the server; 0 is a real value.
            authorizedHours: trimmed === "" ? "" : trimmed,
          }),
        }
      );
      const data = (await res.json()) as {
        error?: string;
        id?: string;
        authorizedHours?: number | null;
        createdFromProfile?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.error ?? USER_FACING_SYSTEM_ERROR);
      }
      setAuthorizations((prev) =>
        prev.map((a) =>
          a.id === authId
            ? {
                ...a,
                id: data.id ?? a.id,
                authorizedHours:
                  data.authorizedHours === undefined
                    ? trimmed === ""
                      ? null
                      : Number(trimmed)
                    : data.authorizedHours,
                notes: data.createdFromProfile ? null : a.notes,
              }
            : a
        )
      );
      setEditingAuthHoursId(null);
      router.refresh();
    } catch (err) {
      setError(friendlyClientError(err));
    } finally {
      setAuthHoursBusyId(null);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4">
      <div>
        <h3 className="text-sm font-semibold text-brand-black">Authorization history</h3>
        <p className="mt-1 text-xs text-brand-black/60">
          Each authorization period is stored separately. The latest start date syncs to the
          client profile fields team members see elsewhere. Marking service complete does not
          archive the client or remove assignments.
        </p>
      </div>

      {authorizations.length > 0 ? (
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-100">
          {authorizations.map((a) => {
            const complete = Boolean(a.completedAt);
            return (
              <li key={a.id} className="px-3 py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-brand-black">
                    {a.authorizationNumber?.trim() || "No auth #"}
                    {complete ? (
                      <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">
                        Service complete
                      </span>
                    ) : null}
                  </span>
                  <span className="text-xs text-brand-black/55">
                    {a.startDate.slice(0, 10)} – {(a.endDate ?? "open").toString().slice(0, 10)}
                  </span>
                </div>
                <p className="text-xs text-brand-black/65">
                  {displayServiceCatalogName(a.serviceName) || "Service"}
                  {a.authorizedHours != null ? ` · ${a.authorizedHours} hrs authorized` : ""}
                  {complete && a.completionSource
                    ? ` · marked ${a.completionSource === "auto" ? "automatically" : "manually"}`
                    : ""}
                </p>
                {a.notes?.trim() ? (
                  <p className="mt-1 text-xs text-brand-black/50">{a.notes}</p>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {canCorrectAuthorizationNumber ? (
                    editingAuthNumberId === a.id ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="block text-xs">
                          <span className="font-medium text-brand-black/70">
                            Authorization number
                          </span>
                          <input
                            type="text"
                            value={editAuthNumberValue}
                            onChange={(e) => setEditAuthNumberValue(e.target.value)}
                            disabled={authNumberBusyId === a.id}
                            className="mt-1 block min-w-[12rem] rounded-lg border border-neutral-200 px-2 py-1 text-sm"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={authNumberBusyId === a.id}
                          onClick={() => void saveAuthNumber(a.id)}
                          className="rounded-lg bg-brand-green px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-green/90 disabled:opacity-50"
                        >
                          {authNumberBusyId === a.id ? "Saving…" : "Save"}
                        </button>
                        <button
                          type="button"
                          disabled={authNumberBusyId === a.id}
                          onClick={() => setEditingAuthNumberId(null)}
                          className="text-xs font-semibold text-brand-black/60 hover:underline disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => beginEditAuthNumber(a)}
                        className="text-xs font-semibold text-brand-green hover:underline"
                      >
                        Edit authorization number
                      </button>
                    )
                  ) : null}
                  {canCorrectAuthorizedHours ? (
                    editingAuthHoursId === a.id ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="block text-xs">
                          <span className="font-medium text-brand-black/70">
                            Authorized hours
                          </span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={editAuthHoursValue}
                            onChange={(e) => setEditAuthHoursValue(e.target.value)}
                            disabled={authHoursBusyId === a.id}
                            placeholder="Leave blank to clear"
                            className="mt-1 block min-w-[10rem] rounded-lg border border-neutral-200 px-2 py-1 text-sm"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={authHoursBusyId === a.id}
                          onClick={() => void saveAuthHours(a.id)}
                          className="rounded-lg bg-brand-green px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-green/90 disabled:opacity-50"
                        >
                          {authHoursBusyId === a.id ? "Saving…" : "Save"}
                        </button>
                        <button
                          type="button"
                          disabled={authHoursBusyId === a.id}
                          onClick={() => setEditingAuthHoursId(null)}
                          className="text-xs font-semibold text-brand-black/60 hover:underline disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => beginEditAuthHours(a)}
                        className="text-xs font-semibold text-brand-green hover:underline"
                      >
                        Edit authorized hours
                      </button>
                    )
                  ) : null}
                  {canCorrectEndDate ? (
                    editingEndDateId === a.id ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="block text-xs">
                          <span className="font-medium text-brand-black/70">End date</span>
                          <input
                            type="date"
                            value={editEndDateValue}
                            min={a.startDate.slice(0, 10)}
                            onChange={(e) => setEditEndDateValue(e.target.value)}
                            disabled={endDateBusyId === a.id}
                            className="mt-1 block rounded-lg border border-neutral-200 px-2 py-1 text-sm"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={endDateBusyId === a.id}
                          onClick={() => void saveEndDate(a.id, a.startDate)}
                          className="rounded-lg bg-brand-green px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-green/90 disabled:opacity-50"
                        >
                          {endDateBusyId === a.id ? "Saving…" : "Save"}
                        </button>
                        <button
                          type="button"
                          disabled={endDateBusyId === a.id}
                          onClick={() => setEditingEndDateId(null)}
                          className="text-xs font-semibold text-brand-black/60 hover:underline disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => beginEditEndDate(a)}
                        className="text-xs font-semibold text-brand-green hover:underline"
                      >
                        Edit end date
                      </button>
                    )
                  ) : null}
                  {canManageCompletion && a.endDate && !isProfileAuthorizationSentinel(a.id) ? (
                    complete ? (
                      <button
                        type="button"
                        disabled={completionBusyId === a.id}
                        onClick={() => void setCompletion(a.id, "undo")}
                        className="text-xs font-semibold text-brand-green hover:underline disabled:opacity-50"
                      >
                        {completionBusyId === a.id ? "Working…" : "Undo service complete"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={completionBusyId === a.id}
                        onClick={() => void setCompletion(a.id, "complete")}
                        className="text-xs font-semibold text-brand-green hover:underline disabled:opacity-50"
                      >
                        {completionBusyId === a.id ? "Working…" : "Mark service complete"}
                      </button>
                    )
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-brand-black/60">No authorization periods recorded yet.</p>
      )}

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {error}
        </p>
      ) : null}
      {warning ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          {warning}
        </p>
      ) : null}

      {showBootstrapForm ? (
        <form
          onSubmit={(e) => void submitBootstrap(e)}
          className="space-y-3 rounded-lg border border-brand-green/30 bg-brand-green/5 p-4"
        >
          <div>
            <h4 className="text-sm font-semibold text-brand-black">Add authorization</h4>
            <p className="mt-1 text-xs text-brand-black/65">
              Super Admin only — creates this client&apos;s first authorization for the current
              service so the auth # and optional hours/end date sync to the profile and warnings.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm sm:col-span-2">
              <span className="font-medium text-brand-black/80">Authorization number</span>
              <input
                type="text"
                required
                value={bootstrapAuthNumber}
                onChange={(e) => setBootstrapAuthNumber(e.target.value)}
                disabled={bootstrapBusy}
                className="mt-1 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-brand-black/80">Start date</span>
              <input
                type="date"
                required
                value={bootstrapStartDate}
                onChange={(e) => setBootstrapStartDate(e.target.value)}
                disabled={bootstrapBusy}
                className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-brand-black/80">End date (optional)</span>
              <input
                type="date"
                value={bootstrapEndDate}
                onChange={(e) => setBootstrapEndDate(e.target.value)}
                disabled={bootstrapBusy}
                className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm sm:col-span-2">
              <span className="font-medium text-brand-black/80">Authorized hours (optional)</span>
              <input
                type="number"
                min={0}
                step="any"
                value={bootstrapHours}
                onChange={(e) => setBootstrapHours(e.target.value)}
                disabled={bootstrapBusy}
                className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </label>
          </div>
          {saved ? (
            <p className="text-sm font-medium text-brand-green">Authorization added.</p>
          ) : null}
          <button
            type="submit"
            disabled={bootstrapBusy || (!defaultServiceId && !serviceId)}
            className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white hover:bg-brand-green/90 disabled:opacity-50"
          >
            {bootstrapBusy ? "Saving…" : "Add authorization"}
          </button>
        </form>
      ) : null}

      {showBeginNewServiceHint ? (
        <div className="space-y-2 border-t border-neutral-100 pt-4">
          <h4 className="text-sm font-semibold text-brand-black">Renew / add new authorization</h4>
          <p className="text-sm text-brand-black/70">
            This enrollment is archived or closing. Do not add a renewal here — that would keep work
            on a closed client. Open the Referral Queue and use{" "}
            <span className="font-semibold">Begin New Service</span> to start a new enrollment for
            the same person.
          </p>
        </div>
      ) : canWrite ? (
        <form
          onSubmit={(e) => void submit(e)}
          className="space-y-3 rounded-lg border border-brand-green/30 bg-brand-green/5 p-4"
        >
          <div>
            <h4 className="text-sm font-semibold text-brand-black">
              Renew / add new authorization
            </h4>
            <p className="mt-1 text-xs text-brand-black/65">
              Adds a new period on this same client. Use this for renewals and typo-free new auth
              numbers — not for a different service (that needs Begin New Service).
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm sm:col-span-2">
              <span className="font-medium text-brand-black/80">Authorization number</span>
              <input
                type="text"
                value={authorizationNumber}
                onChange={(e) => setAuthorizationNumber(e.target.value)}
                disabled={busy}
                className="mt-1 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm sm:col-span-2">
              <span className="font-medium text-brand-black/80">Service</span>
              <select
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                disabled={busy || Boolean(defaultServiceId)}
                className="mt-1 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm"
              >
                {serviceOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {displayServiceCatalogName(s.name)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="font-medium text-brand-black/80">Start date</span>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                disabled={busy}
                className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-brand-black/80">End date (optional)</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                disabled={busy}
                className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-brand-black/80">Authorized hours (optional)</span>
              <input
                type="number"
                min={0}
                step="any"
                value={authorizedHours}
                onChange={(e) => setAuthorizedHours(e.target.value)}
                disabled={busy}
                className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-sm sm:col-span-2">
              <span className="font-medium text-brand-black/80">Notes</span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                disabled={busy}
                className="mt-1 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
              />
            </label>
          </div>
          {saved ? (
            <p className="text-sm font-medium text-brand-green">Authorization renewed / added.</p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white hover:bg-brand-green/90 disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save new authorization"}
          </button>
        </form>
      ) : null}
    </section>
  );
}
