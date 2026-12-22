"use client";

import { SignaturePad } from "@/components/signature-pad";
import { USER_FACING_SYSTEM_ERROR } from "@wayfinder/supabase/error-log";
import { useCallback, useEffect, useState } from "react";

type Status = {
  serviceMonth: string;
  serviceMonthLabel: string;
  availableMonths?: Array<{ serviceMonth: string; serviceMonthLabel: string }>;
  hasParticipantSignature: boolean;
  hasGuardianSignature: boolean;
  participantSignedAtDate?: string | null;
  guardianSignedAtDate?: string | null;
  emailSigningAllowed: boolean;
};

function confirmReplacesSignature(monthLabel: string): boolean {
  return window.confirm(
    `This replaces the signature on file for ${monthLabel}. Continue?`
  );
}

type Props = {
  clientId: string;
};

export function SeClientTimesheetSignatureSection({ clientId }: Props) {
  const [status, setStatus] = useState<Status | null>(null);
  const [canAllowEmailSigning, setCanAllowEmailSigning] = useState(false);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [participantSignature, setParticipantSignature] = useState("");
  const [guardianSignature, setGuardianSignature] = useState("");
  const [includeGuardian, setIncludeGuardian] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    async (month?: string | null) => {
      setLoading(true);
      const qs =
        month && month.trim()
          ? `?month=${encodeURIComponent(month.trim())}`
          : "";
      const res = await fetch(`/api/clients/${clientId}/se-timesheet-signature${qs}`);
      const data = (await res.json()) as {
        status?: Status | null;
        canAllowEmailSigning?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? USER_FACING_SYSTEM_ERROR);
        setStatus(null);
        setCanAllowEmailSigning(false);
      } else {
        setStatus(data.status ?? null);
        setCanAllowEmailSigning(Boolean(data.canAllowEmailSigning));
        setPickedMonth((prev) => month ?? prev ?? data.status?.serviceMonth ?? null);
        setIncludeGuardian(Boolean(data.status?.hasGuardianSignature));
        setError(data.status ? null : (data.message ?? null));
      }
      setLoading(false);
    },
    [clientId]
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const activeMonth = pickedMonth || status?.serviceMonth || null;
  const activeLabel =
    status?.availableMonths?.find((m) => m.serviceMonth === activeMonth)?.serviceMonthLabel ||
    status?.serviceMonthLabel ||
    "";

  async function submitSignatures() {
    if (!status || !activeMonth || !participantSignature.startsWith("data:image/")) {
      setError("Ask the participant to sign before submitting.");
      return;
    }
    if (includeGuardian && !guardianSignature.startsWith("data:image/")) {
      setError("Ask the guardian to sign, or turn off guardian signature.");
      return;
    }
    if (
      status.hasParticipantSignature &&
      !confirmReplacesSignature(activeLabel)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/clients/${clientId}/se-timesheet-signature`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serviceMonth: activeMonth,
        participantSignatureDataUrl: participantSignature,
        guardianSignatureDataUrl: includeGuardian ? guardianSignature : null,
        clearGuardian: !includeGuardian,
      }),
    });
    const data = (await res.json()) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? USER_FACING_SYSTEM_ERROR);
      return;
    }
    setMessage("SE timesheet signature saved.");
    setParticipantSignature("");
    setGuardianSignature("");
    void reload(activeMonth);
  }

  async function toggleEmailSigning(allowed: boolean) {
    if (!activeMonth || !canAllowEmailSigning) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/clients/${clientId}/se-timesheet-email-signing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serviceMonth: activeMonth, allowed }),
    });
    const data = (await res.json()) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? USER_FACING_SYSTEM_ERROR);
      return;
    }
    setMessage(
      allowed
        ? "Email signing allowed for this month (no email sent)."
        : "Email signing allowance removed."
    );
    void reload(activeMonth);
  }

  if (loading) {
    return <p className="text-sm text-brand-black/60">Checking SE timesheet signatures…</p>;
  }

  if (!status) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-neutral-50/80 p-4">
        {error ? (
          <p className="text-sm text-red-700">{error}</p>
        ) : (
          <p className="text-sm text-brand-black/70">
            SE timesheet signatures are available for Traditional Supported Employment service
            months from January 2027 onward.
          </p>
        )}
      </div>
    );
  }

  const onFileSummary =
    status.hasParticipantSignature
      ? `Participant signature on file for ${activeLabel}${
          status.participantSignedAtDate ? ` — dated ${status.participantSignedAtDate}` : ""
        }${
          status.hasGuardianSignature
            ? `; guardian${
                status.guardianSignedAtDate ? ` dated ${status.guardianSignedAtDate}` : ""
              }`
            : ""
        }.`
      : null;

  return (
    <section className="rounded-xl border border-neutral-200 bg-neutral-50/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-brand-black">
          SE timesheet signatures
        </h3>
        {status.hasParticipantSignature ? (
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">
            Received — {activeLabel}
          </span>
        ) : (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
            Signature needed
          </span>
        )}
      </div>

      {message ? <p className="mt-2 text-sm text-emerald-800">{message}</p> : null}
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}

      {(status.availableMonths?.length ?? 0) > 1 ? (
        <label className="mt-3 block text-sm text-brand-black/80">
          Service month for this signature
          <select
            className="mt-1 block rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
            value={activeMonth ?? ""}
            onChange={(e) => {
              const next = e.target.value;
              setPickedMonth(next);
              void reload(next);
            }}
          >
            {(status.availableMonths ?? []).map((m) => (
              <option key={m.serviceMonth} value={m.serviceMonth}>
                {m.serviceMonthLabel}
                {m.serviceMonth === status.serviceMonth ? " (default)" : ""}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-brand-black/55">
            A new signature is required each service month.
          </span>
        </label>
      ) : (
        <p className="mt-2 text-xs text-brand-black/55">Applying to {activeLabel}.</p>
      )}

      {onFileSummary ? (
        <p className="mt-2 text-sm text-brand-black/70">{onFileSummary}</p>
      ) : null}

      <div className="mt-4 space-y-4">
        {status.hasParticipantSignature ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            Collecting a new signature replaces the signature on file for {activeLabel}. The date
            printed beside the signature is the date it is saved (not a time stamped on the
            image).
          </p>
        ) : (
          <p className="text-sm text-brand-black/70">
            Collect the participant signature in person on a team member&apos;s device. Guardian
            signature is optional. The date printed beside a signature is the date it is saved.
          </p>
        )}

        <SignaturePad
          value={participantSignature}
          onChange={setParticipantSignature}
          disabled={busy}
          label="Participant signature"
        />

        <label className="flex items-center gap-2 text-sm text-brand-black/80">
          <input
            type="checkbox"
            checked={includeGuardian}
            disabled={busy}
            onChange={(e) => setIncludeGuardian(e.target.checked)}
          />
          Include guardian signature (optional)
        </label>

        {includeGuardian ? (
          <SignaturePad
            value={guardianSignature}
            onChange={setGuardianSignature}
            disabled={busy}
            label="Guardian signature"
          />
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void submitSignatures()}
            className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Save SE timesheet signature
          </button>
        </div>
      </div>

      {canAllowEmailSigning ? (
        <div className="mt-5 rounded-lg border border-neutral-200 bg-white px-3 py-3">
          <p className="text-sm font-medium text-brand-black">Email signing allowance</p>
          <p className="mt-1 text-xs text-brand-black/60">
            Super Admin only. Allowing does not send an email. Do not offer emailed signing to
            specialists or other team members.
          </p>
          <label className="mt-3 flex items-center gap-2 text-sm text-brand-black/80">
            <input
              type="checkbox"
              checked={status.emailSigningAllowed}
              disabled={busy}
              onChange={(e) => void toggleEmailSigning(e.target.checked)}
            />
            Allow emailed signing for {activeLabel}
          </label>
        </div>
      ) : null}
    </section>
  );
}
