'use client';

import { useEffect, useState } from 'react';
import {
  GVRA_SE_2027_EFFECTIVE_MONTH,
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';

function defaultServiceMonth(): string {
  const current = new Date().toISOString().slice(0, 7);
  return current >= GVRA_SE_2027_EFFECTIVE_MONTH ? current : GVRA_SE_2027_EFFECTIVE_MONTH;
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
  const [clientName, setClientName] = useState(initialClientName);
  const [specialistName, setSpecialistName] = useState(esName || user.displayName);
  const [reportMonth, setReportMonth] = useState(defaultServiceMonth());
  const [monthError, setMonthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialClientName) setClientName(initialClientName);
  }, [initialClientName]);

  useEffect(() => {
    setSpecialistName(esName || user.displayName);
  }, [esName, user.displayName]);

  const handleMonthChange = (value: string) => {
    setReportMonth(value);
    if (value && !isGvraSe2027ServiceMonth(value)) {
      setMonthError(GVRA_SE_2027_MONTH_ERROR);
    } else {
      setMonthError(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!clientName.trim()) {
      onError('Please enter the client name.');
      return;
    }
    if (!isGvraSe2027ServiceMonth(reportMonth)) {
      setMonthError(GVRA_SE_2027_MONTH_ERROR);
      onError(GVRA_SE_2027_MONTH_ERROR);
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
            seSpecialistName: specialistName.trim() || user.displayName,
            month: reportMonth,
          },
          wayfinderClientId,
        }),
      });
      const data = await res.json().catch(() => ({ error: `Server error (${res.status})` }));
      if (!res.ok) throw new Error(data.error || 'Submission failed');
      onSuccess(
        data.message ||
          'SE Time Sheet submitted successfully. You will receive a confirmation email shortly.'
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col items-center min-h-screen bg-gray-50 p-4">
      <div className="bg-white p-8 rounded-2xl shadow-lg w-full max-w-2xl mt-10">
        {onBack ? (
          <button type="button" onClick={onBack} className="text-sm text-gray-500 hover:text-green-600 mb-4">
            ← Back
          </button>
        ) : null}
        <h1 className="text-3xl font-bold mb-2 text-center text-green-800">SE Time Sheet</h1>
        <p className="text-gray-600 mb-6 text-center text-sm">
          GVRA Supported Employment Time Sheet for service months from January 2027 onward.
        </p>
        {monthError ? (
          <div className="mb-4 p-3 bg-red-50 border border-red-300 text-red-800 rounded-lg text-sm">
            {monthError}
          </div>
        ) : null}
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Client Name</label>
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
          <div>
            <label className="block text-gray-700 font-semibold mb-1">
              SE Employment Specialist Name (completer)
            </label>
            <input
              type="text"
              value={specialistName}
              onChange={(e) => setSpecialistName(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <button
            type="submit"
            disabled={submitting || Boolean(monthError)}
            className="w-full mt-4 py-3 px-4 bg-green-700 text-white font-semibold rounded-lg shadow-md hover:bg-green-600 disabled:opacity-50"
          >
            {submitting ? 'Generating…' : 'Generate & Submit Time Sheet'}
          </button>
        </form>
      </div>
    </div>
  );
}
