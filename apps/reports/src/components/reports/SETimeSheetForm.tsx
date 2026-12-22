'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GVRA_SE_2027_EFFECTIVE_MONTH,
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';
import {
  computeSeTimesheetTotals,
  gvraSeDatesOfServiceFromMonthKey,
  type SeTimesheetReviewRow,
} from '@/lib/gvra-se-timesheet-autofill';
import { GVRA_SE_PROVIDER_NAME } from '@/lib/se-timesheet-prefill';
import {
  GVRA_SE_ACTIVITY_CATEGORIES,
  gvraSeActivityCategoryLabel,
  type GvraSeActivityCategory,
} from '@wayfinder/supabase/gvra-se-activity';

function defaultServiceMonth(): string {
  const current = new Date().toISOString().slice(0, 7);
  return current >= GVRA_SE_2027_EFFECTIVE_MONTH ? current : GVRA_SE_2027_EFFECTIVE_MONTH;
}

function emptyRow(): SeTimesheetReviewRow {
  return {
    serviceDate: '',
    startTime: '',
    endTime: '',
    durationMinutes: null,
    inCommunity: null,
    isDirect: null,
    categories: [],
    otherDescription: '',
  };
}

function downloadPdfBase64(base64: string, fileName: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

interface Props {
  user: { email: string; displayName: string };
  esName: string;
  initialClientName?: string;
  wayfinderClientId?: string | null;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onBack?: () => void;
}

export function SETimeSheetForm({
  user,
  esName,
  initialClientName = '',
  wayfinderClientId = null,
  onSuccess,
  onError,
  onBack,
}: Props) {
  const [step, setStep] = useState<'setup' | 'review'>('setup');
  const [clientName, setClientName] = useState(initialClientName);
  const [specialistName, setSpecialistName] = useState(esName || user.displayName);
  const [vrAuthorization, setVrAuthorization] = useState('');
  const [datesOfService, setDatesOfService] = useState('');
  const [reportMonth, setReportMonth] = useState(defaultServiceMonth());
  const [monthError, setMonthError] = useState<string | null>(null);
  const [rows, setRows] = useState<SeTimesheetReviewRow[]>([]);
  const [signatureNote, setSignatureNote] = useState('');
  const [totalDirectHours, setTotalDirectHours] = useState('');
  const [totalIndirectHours, setTotalIndirectHours] = useState('');
  const [grandTotalHours, setGrandTotalHours] = useState('');
  const [totalsTouched, setTotalsTouched] = useState(false);
  const [loadingPrefill, setLoadingPrefill] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialClientName) setClientName(initialClientName);
  }, [initialClientName]);

  useEffect(() => {
    setSpecialistName(esName || user.displayName);
  }, [esName, user.displayName]);

  const computedTotals = useMemo(() => computeSeTimesheetTotals(rows), [rows]);

  useEffect(() => {
    if (step !== 'review' || totalsTouched) return;
    setTotalDirectHours(computedTotals.directHours);
    setTotalIndirectHours(computedTotals.indirectHours);
    setGrandTotalHours(computedTotals.grandTotalHours);
  }, [computedTotals, step, totalsTouched]);

  const handleMonthChange = (value: string) => {
    setReportMonth(value);
    if (value && !isGvraSe2027ServiceMonth(value)) {
      setMonthError(GVRA_SE_2027_MONTH_ERROR);
    } else {
      setMonthError(null);
    }
  };

  const loadReviewData = useCallback(async () => {
    if (!clientName.trim()) {
      onError('Please enter the participant name.');
      return;
    }
    if (!isGvraSe2027ServiceMonth(reportMonth)) {
      setMonthError(GVRA_SE_2027_MONTH_ERROR);
      onError(GVRA_SE_2027_MONTH_ERROR);
      return;
    }

    setLoadingPrefill(true);
    setTotalsTouched(false);
    try {
      if (wayfinderClientId) {
        const res = await fetch(
          `/api/wayfinder/se-timesheet-prefill?clientId=${encodeURIComponent(wayfinderClientId)}&month=${encodeURIComponent(reportMonth)}`
        );
        const data = await res.json().catch(() => ({ error: `Server error (${res.status})` }));
        if (!res.ok) throw new Error(data.error || 'Could not load Wayfinder data');

        setClientName(String(data.participantName ?? clientName));
        setSpecialistName(String(data.specialistName ?? specialistName));
        setVrAuthorization(String(data.vrAuthorization ?? ''));
        setDatesOfService(String(data.datesOfService ?? ''));
        setRows(Array.isArray(data.entries) ? data.entries : []);

        const sigs = data.signatures as { hasParticipant?: boolean; hasGuardian?: boolean } | undefined;
        if (sigs?.hasParticipant || sigs?.hasGuardian) {
          const parts = [];
          if (sigs.hasParticipant) parts.push('participant');
          if (sigs.hasGuardian) parts.push('guardian');
          setSignatureNote(
            `Saved ${parts.join(' and ')} signature(s) for this month will be included on the PDF.`
          );
        } else {
          setSignatureNote('No saved participant/guardian signatures for this month.');
        }
      } else {
        setDatesOfService(gvraSeDatesOfServiceFromMonthKey(reportMonth));
        setRows([]);
        setSignatureNote('Manual client — add time rows below or submit header-only.');
      }
      setStep('review');
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoadingPrefill(false);
    }
  }, [clientName, onError, reportMonth, specialistName, wayfinderClientId]);

  const updateRow = (index: number, patch: Partial<SeTimesheetReviewRow>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    setTotalsTouched(false);
  };

  const toggleCategory = (index: number, slug: GvraSeActivityCategory) => {
    setRows((prev) =>
      prev.map((row, i) => {
        if (i !== index) return row;
        const has = row.categories.includes(slug);
        return {
          ...row,
          categories: has
            ? row.categories.filter((c) => c !== slug)
            : [...row.categories, slug],
        };
      })
    );
    setTotalsTouched(false);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    if (!clientName.trim()) {
      onError('Participant name is required.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/reports/se-timesheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportData: {
            clientName: clientName.trim(),
            seSpecialistName: specialistName.trim(),
            month: reportMonth,
            vrAuthorization: vrAuthorization.trim(),
            datesOfService: datesOfService.trim(),
            entries: rows,
            totalDirectHours,
            totalIndirectHours,
            grandTotalHours,
          },
          wayfinderClientId,
        }),
      });
      const data = await res.json().catch(() => ({ error: `Server error (${res.status})` }));
      if (!res.ok) throw new Error(data.error || 'Submission failed');

      if (typeof data.pdfBase64 === 'string' && data.pdfBase64) {
        downloadPdfBase64(
          data.pdfBase64,
          (data.fileName as string) || `${clientName.trim()} - SE Time Sheet.pdf`
        );
      }

      onSuccess(
        data.message ||
          'SE Time Sheet submitted successfully! A copy is attached in the confirmation email.'
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  if (step === 'setup') {
    return (
      <div className="flex flex-col items-center min-h-screen bg-gray-50 p-4">
        <div className="bg-white p-8 rounded-2xl shadow-lg w-full max-w-2xl mt-10">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="text-sm text-gray-500 hover:text-green-600 mb-4"
            >
              ← Back
            </button>
          ) : null}
          <h1 className="text-3xl font-bold mb-2 text-center text-green-800">SE Time Sheet</h1>
          <p className="text-gray-600 mb-6 text-center text-sm">
            Choose the participant and service month, then review autofilled time before generating
            the official GVRA PDF.
          </p>
          {monthError ? (
            <div className="mb-4 p-3 bg-red-50 border border-red-300 text-red-800 rounded-lg text-sm">
              {monthError}
            </div>
          ) : null}
          <div className="space-y-6">
            <div>
              <label className="block text-gray-700 font-semibold mb-1">Participant Name</label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-gray-700 font-semibold mb-1">Service Month</label>
              <input
                type="month"
                min={GVRA_SE_2027_EFFECTIVE_MONTH}
                value={reportMonth}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
            <button
              type="button"
              onClick={loadReviewData}
              disabled={loadingPrefill || Boolean(monthError)}
              className="w-full py-3 px-4 bg-green-700 text-white font-semibold rounded-lg shadow-md hover:bg-green-600 disabled:opacity-50"
            >
              {loadingPrefill ? 'Loading Wayfinder data…' : 'Continue to review'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center min-h-screen bg-gray-50 p-4 pb-16">
      <div className="bg-white p-6 md:p-8 rounded-2xl shadow-lg w-full max-w-6xl mt-6">
        <button
          type="button"
          onClick={() => setStep('setup')}
          className="text-sm text-gray-500 hover:text-green-600 mb-4"
        >
          ← Change month or participant
        </button>
        <h1 className="text-2xl md:text-3xl font-bold mb-2 text-green-800">Review SE Time Sheet</h1>
        <p className="text-sm text-gray-600 mb-4">
          Service month {reportMonth}. Edit any field before submitting.
        </p>
        {signatureNote ? (
          <p className="text-sm text-green-700 mb-4 bg-green-50 border border-green-200 rounded-lg p-3">
            {signatureNote}
          </p>
        ) : null}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <Field label="Participant Name">
            <input
              type="text"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </Field>
          <Field label="Provider Name">
            <input
              type="text"
              value={GVRA_SE_PROVIDER_NAME}
              readOnly
              className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-100"
            />
          </Field>
          <Field label="VR Authorization Number">
            <input
              type="text"
              value={vrAuthorization}
              onChange={(e) => setVrAuthorization(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </Field>
          <Field label="Dates of Service">
            <input
              type="text"
              value={datesOfService}
              onChange={(e) => setDatesOfService(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </Field>
          <Field label="SE Employment Specialist Name">
            <input
              type="text"
              value={specialistName}
              onChange={(e) => setSpecialistName(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </Field>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-semibold text-gray-800">Time entries</h2>
            <button
              type="button"
              onClick={() => setRows((prev) => [...prev, emptyRow()])}
              className="text-sm text-green-700 hover:text-green-900 font-medium"
            >
              + Add row
            </button>
          </div>
          {!rows.length ? (
            <p className="text-sm text-gray-500 mb-4">No entries for this month yet. Add rows if needed.</p>
          ) : null}
          <div className="overflow-x-auto border border-gray-200 rounded-lg">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-100 text-left">
                <tr>
                  <th className="p-2">Date</th>
                  <th className="p-2">Start</th>
                  <th className="p-2">End</th>
                  <th className="p-2">Hours</th>
                  <th className="p-2">In community</th>
                  <th className="p-2">Direct / Indirect</th>
                  <th className="p-2">Activities</th>
                  <th className="p-2">Other</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`row-${index}`} className="border-t border-gray-100 align-top">
                    <td className="p-2">
                      <input
                        type="date"
                        value={row.serviceDate}
                        onChange={(e) => updateRow(index, { serviceDate: e.target.value })}
                        className="w-36 px-2 py-1 border rounded"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={row.startTime}
                        onChange={(e) => updateRow(index, { startTime: e.target.value })}
                        placeholder="e.g. 9:00 AM"
                        className="w-24 px-2 py-1 border rounded"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={row.endTime}
                        onChange={(e) => updateRow(index, { endTime: e.target.value })}
                        placeholder="e.g. 10:00 AM"
                        className="w-24 px-2 py-1 border rounded"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={0}
                        step={0.25}
                        value={
                          row.durationMinutes != null && row.durationMinutes > 0
                            ? Math.round((row.durationMinutes / 60) * 100) / 100
                            : ''
                        }
                        onChange={(e) => {
                          const hrs = Number(e.target.value);
                          updateRow(index, {
                            durationMinutes:
                              e.target.value === '' || !Number.isFinite(hrs)
                                ? null
                                : Math.round(hrs * 60),
                          });
                        }}
                        className="w-20 px-2 py-1 border rounded"
                      />
                    </td>
                    <td className="p-2">
                      <select
                        value={
                          row.inCommunity === null
                            ? ''
                            : row.inCommunity
                              ? 'yes'
                              : 'no'
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          updateRow(index, {
                            inCommunity: v === '' ? null : v === 'yes',
                          });
                        }}
                        className="w-24 px-2 py-1 border rounded"
                      >
                        <option value="">—</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        value={
                          row.isDirect === null ? '' : row.isDirect ? 'direct' : 'indirect'
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          updateRow(index, {
                            isDirect: v === '' ? null : v === 'direct',
                          });
                        }}
                        className="w-28 px-2 py-1 border rounded"
                      >
                        <option value="">—</option>
                        <option value="direct">Direct</option>
                        <option value="indirect">Indirect</option>
                      </select>
                    </td>
                    <td className="p-2 min-w-[12rem]">
                      <div className="flex flex-col gap-1 max-h-32 overflow-y-auto">
                        {GVRA_SE_ACTIVITY_CATEGORIES.map((slug) => (
                          <label key={slug} className="flex items-center gap-1 text-xs">
                            <input
                              type="checkbox"
                              checked={row.categories.includes(slug)}
                              onChange={() => toggleCategory(index, slug)}
                            />
                            {gvraSeActivityCategoryLabel(slug)}
                          </label>
                        ))}
                      </div>
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={row.otherDescription}
                        onChange={(e) => updateRow(index, { otherDescription: e.target.value })}
                        className="w-32 px-2 py-1 border rounded"
                      />
                    </td>
                    <td className="p-2">
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
                        className="text-red-600 hover:text-red-800 text-xs"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6">
          <Field label="Total Direct Hours">
            <input
              type="text"
              value={totalDirectHours}
              onChange={(e) => {
                setTotalsTouched(true);
                setTotalDirectHours(e.target.value);
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </Field>
          <Field label="Total Indirect Hours">
            <input
              type="text"
              value={totalIndirectHours}
              onChange={(e) => {
                setTotalsTouched(true);
                setTotalIndirectHours(e.target.value);
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </Field>
          <Field label="Grand Total of Hours">
            <input
              type="text"
              value={grandTotalHours}
              onChange={(e) => {
                setTotalsTouched(true);
                setGrandTotalHours(e.target.value);
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </Field>
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className="w-full mt-8 py-3 px-4 bg-green-700 text-white font-semibold rounded-lg shadow-md hover:bg-green-600 disabled:opacity-50"
        >
          {submitting ? 'Generating & submitting…' : 'Generate PDF & submit'}
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-gray-700 font-semibold mb-1 text-sm">{label}</label>
      {children}
    </div>
  );
}
