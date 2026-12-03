"use client";

import { FormalReportLaunchLink } from "@/components/formal-report-launch-link";
import {
  friendlyClientError,
  parseApiErrorResponse,
} from "@wayfinder/supabase/error-log";
import { useCallback, useState, useTransition } from "react";

type Props = {
  clientId: string;
  clientName: string;
  esName?: string | null;
  defaultFrom: string;
  defaultTo: string;
  /** Timesheet prior-service access context (month YYYY-MM + source ES). */
  timesheetMonth?: string | null;
  timesheetEsUserId?: string | null;
};

export function ClientActivityReportPanel({
  clientId,
  clientName,
  esName,
  defaultFrom,
  defaultTo,
  timesheetMonth = null,
  timesheetEsUserId = null,
}: Props) {
  const [dateFrom, setDateFrom] = useState(defaultFrom);
  const [dateTo, setDateTo] = useState(defaultTo);
  const [reportText, setReportText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  const generate = useCallback(() => {
    setError(null);
    setCopied(false);
    startTransition(async () => {
      try {
        const params = new URLSearchParams({
          client: clientId,
          from: dateFrom,
          to: dateTo,
          format: "text",
        });
        if (timesheetMonth) params.set("month", timesheetMonth);
        if (timesheetEsUserId) params.set("es", timesheetEsUserId);
        const res = await fetch(`/api/exports/client-activity-report?${params.toString()}`);
        if (!res.ok) {
          const parsed = await parseApiErrorResponse(res);
          throw new Error(parsed.message);
        }
        const text = await res.text();
        setReportText(text);
      } catch (e) {
        setError(friendlyClientError(e));
        setReportText(null);
      }
    });
  }, [clientId, dateFrom, dateTo, timesheetMonth, timesheetEsUserId]);

  async function copyReport() {
    if (!reportText) return;
    try {
      await navigator.clipboard.writeText(reportText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Copy failed — select the text below and copy manually.");
    }
  }

  const csvParams = new URLSearchParams({
    client: clientId,
    from: dateFrom,
    to: dateTo,
    format: "csv",
  });
  if (timesheetMonth) csvParams.set("month", timesheetMonth);
  if (timesheetEsUserId) csvParams.set("es", timesheetEsUserId);
  const csvHref = `/api/exports/client-activity-report?${csvParams.toString()}`;

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-brand-black/60">
        Generate Activity Report
      </h2>
      <p className="mt-1 text-xs text-brand-black/60">
        Build a summary for {clientName} that you can copy when completing official reports.
        Includes contacts, applications, stage updates, and meetings.
      </p>
      <div className="mt-3">
        <FormalReportLaunchLink clientName={clientName} esName={esName} wayfinderClientId={clientId} />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-brand-black">
          From
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            disabled={pending}
          />
        </label>
        <label className="block text-sm font-medium text-brand-black">
          To
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            disabled={pending}
          />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={generate}
          disabled={pending || !dateFrom || !dateTo}
          className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white hover:bg-brand-green/90 disabled:opacity-60"
        >
          {pending ? "Generating…" : "Generate report"}
        </button>
        {reportText ? (
          <button
            type="button"
            onClick={copyReport}
            className="rounded-lg border border-brand-green px-4 py-2 text-sm font-semibold text-brand-green hover:bg-brand-green/5"
          >
            {copied ? "Copied!" : "Copy to clipboard"}
          </button>
        ) : null}
        <a
          href={csvHref}
          className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-brand-black hover:bg-neutral-50"
        >
          Download CSV
        </a>
      </div>
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
      {reportText ? (
        <textarea
          readOnly
          value={reportText}
          rows={16}
          className="mt-4 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 font-mono text-xs leading-relaxed text-brand-black"
          onFocus={(e) => e.target.select()}
        />
      ) : null}
    </div>
  );
}
