'use client';

import { useEffect, useRef, useState } from 'react';
import {
  GVRA_SE_2027_EFFECTIVE_MONTH,
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';

const RECALL_EXCLUDE = [
  'jobDevelopment',
  'month',
  'dateRangeCovers',
  'dateReportSubmitted',
  'hoursOfCoaching',
  'seSpecialistName',
  'jobSeekerName',
];

function defaultServiceMonth(): string {
  const current = new Date().toISOString().slice(0, 7);
  return current >= GVRA_SE_2027_EFFECTIVE_MONTH ? current : GVRA_SE_2027_EFFECTIVE_MONTH;
}

interface Props {
  clientName: string;
  esName: string;
  wayfinderClientId?: string | null;
  adHoc?: boolean;
  initialData: Record<string, unknown>;
  onReview: (data: Record<string, unknown>) => void;
  onBack?: () => void;
}

export function SEMonthly2027Form({
  clientName,
  esName,
  wayfinderClientId,
  adHoc = false,
  initialData,
  onReview,
  onBack,
}: Props) {
  const initialMonth =
    typeof initialData.month === 'string' && isGvraSe2027ServiceMonth(initialData.month)
      ? initialData.month
      : defaultServiceMonth();

  const [data, setData] = useState<Record<string, unknown>>({
    ...initialData,
    jobSeekerName: clientName,
    seSpecialistName: esName,
    seProviderName: 'Joshua Tree Service Group',
  });
  const [loading, setLoading] = useState(true);
  const [recallMessage, setRecallMessage] = useState('');
  const [monthError, setMonthError] = useState<string | null>(null);
  const [reportMonth, setReportMonth] = useState(initialMonth);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    async function loadRecallAndPrefill() {
      if (!clientName) {
        setLoading(false);
        return;
      }

      try {
        if (!adHoc) {
          const recallParams = new URLSearchParams();
          if (wayfinderClientId) {
            recallParams.set('wayfinderClientId', wayfinderClientId);
          } else {
            recallParams.set('clientId', clientName.toLowerCase().replace(/\s/g, ''));
          }
          const recallRes = await fetch(`/api/reports/recall?${recallParams}`);
          if (recallRes.ok) {
            const recalled = await recallRes.json();
            if (recalled && Object.keys(recalled).length > 0) {
              const merged = { ...recalled };
              RECALL_EXCLUDE.forEach((k) => delete merged[k]);
              setData((prev) => ({
                ...merged,
                ...prev,
                seSpecialistName: (prev.seSpecialistName as string) || esName,
                jobSeekerName: clientName,
              }));
              setRecallMessage(
                'Previous report data loaded (except date, hours coached, and job development).'
              );
            } else {
              setRecallMessage('No previous report found for this client.');
            }
          }

          if (wayfinderClientId && isGvraSe2027ServiceMonth(reportMonth)) {
            const prefillRes = await fetch(
              `/api/wayfinder/prefill?clientId=${encodeURIComponent(wayfinderClientId)}&month=${encodeURIComponent(reportMonth)}`
            );
            if (prefillRes.ok) {
              const prefill = await prefillRes.json();
              setData((prev) => ({
                ...prev,
                counselorName: prefill.counselorName || prev.counselorName,
                employmentGoal: prefill.employmentGoal || prev.employmentGoal,
                jobDevelopment: prefill.jobDevelopment || prev.jobDevelopment,
              }));
              if (prefill.jobDevelopment) {
                setRecallMessage((msg) =>
                  msg
                    ? `${msg} Job development pre-filled from Wayfinder contact logs.`
                    : 'Job development pre-filled from Wayfinder contact logs.'
                );
              }
            }
          }
        } else {
          setRecallMessage('Manual client — no prior report recall.');
        }
      } catch {
        setRecallMessage('Could not load previous data.');
      } finally {
        setLoading(false);
      }
    }
    loadRecallAndPrefill();
  }, [clientName, wayfinderClientId, adHoc, reportMonth, esName]);

  const handleMonthChange = (value: string) => {
    setReportMonth(value);
    if (value && !isGvraSe2027ServiceMonth(value)) {
      setMonthError(GVRA_SE_2027_MONTH_ERROR);
    } else {
      setMonthError(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formRef.current) return;
    if (!isGvraSe2027ServiceMonth(reportMonth)) {
      setMonthError(GVRA_SE_2027_MONTH_ERROR);
      return;
    }
    const formData = new FormData(formRef.current);
    const obj: Record<string, unknown> = {};
    const modelValues: string[] = [];
    formData.forEach((value, key) => {
      if (key === 'model') {
        modelValues.push(value as string);
      } else {
        obj[key] = value;
      }
    });
    if (modelValues.length) obj.model = modelValues.join(', ');
    obj.month = reportMonth;
    obj.seSpecialistName = (data.seSpecialistName as string) || esName;
    onReview(obj);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-green-700" />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center min-h-screen bg-gray-50 p-4">
      <div className="bg-white p-8 rounded-2xl shadow-lg w-full max-w-3xl mt-10">
        {onBack ? (
          <button type="button" onClick={onBack} className="text-sm text-gray-500 hover:text-green-600 mb-4">
            ← Back
          </button>
        ) : null}
        <h1 className="text-3xl font-bold mb-4 text-center text-green-800">
          GVRA SE Monthly Report 2027
        </h1>
        <p className="text-sm text-gray-600 mb-4 text-center">
          For service months from January 2027 onward. Completer name is the SE specialist and remains editable.
        </p>
        {recallMessage ? <p className="text-sm text-green-600 mb-4">{recallMessage}</p> : null}
        {monthError ? (
          <div className="mb-4 p-3 bg-red-50 border border-red-300 text-red-800 rounded-lg text-sm">
            {monthError}
          </div>
        ) : null}
        <form ref={formRef} onSubmit={handleSubmit} className="space-y-6">
          <div className="border border-gray-300 rounded-lg p-4">
            <h3 className="text-lg font-semibold mb-2">Identified Supported Employment Model</h3>
            <div className="flex flex-col sm:flex-row space-y-2 sm:space-y-0 sm:space-x-4">
              {['Traditional', 'IPS', 'Customized Supported Employment'].map((m) => (
                <label key={m} className="flex items-center">
                  <input type="checkbox" name="model" value={m} className="form-checkbox text-green-600 rounded-md" />
                  <span className="ml-2">{m}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Month</label>
            <input
              type="month"
              name="month"
              min={GVRA_SE_2027_EFFECTIVE_MONTH}
              value={reportMonth}
              onChange={(e) => handleMonthChange(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Date Report Submitted</label>
            <input
              type="date"
              name="dateReportSubmitted"
              defaultValue={(data.dateReportSubmitted as string) || new Date().toISOString().slice(0, 10)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Job Seeker&apos;s Name</label>
            <input
              type="text"
              name="jobSeekerName"
              value={clientName}
              readOnly
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-gray-100"
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Counselor&apos;s Name</label>
            <input
              type="text"
              name="counselorName"
              defaultValue={(data.counselorName as string) || ''}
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
              name="seSpecialistName"
              value={(data.seSpecialistName as string) || esName}
              onChange={(e) =>
                setData((prev) => ({ ...prev, seSpecialistName: e.target.value }))
              }
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">SE Provider Name</label>
            <input
              type="text"
              name="seProviderName"
              value="Joshua Tree Service Group"
              readOnly
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-gray-100"
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Job Seeker&apos;s Employment Goal</label>
            <input
              type="text"
              name="employmentGoal"
              defaultValue={(data.employmentGoal as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Date Range Report Covers</label>
            <input
              type="text"
              name="dateRangeCovers"
              defaultValue={(data.dateRangeCovers as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Hours of Job Coaching</label>
            <input
              type="text"
              name="hoursOfCoaching"
              defaultValue={(data.hoursOfCoaching as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          {[
            { key: 'medicalConsiderations', label: 'Medical Considerations' },
            { key: 'behavioralHealthConsiderations', label: 'Behavioral Health Considerations' },
            { key: 'sensory', label: 'Sensory' },
            { key: 'assistiveTechnology', label: 'Assistive Technology/Accommodations...' },
            { key: 'releaseOfInformation', label: 'Release of Information/Self-Advocacy' },
            { key: 'jobDevelopment', label: 'Job Development' },
            { key: 'ongoingSupports', label: 'On-going Supports & follow-up' },
            { key: 'potentialBarriers', label: 'Potential Barriers' },
            { key: 'extendedServices', label: 'Extended Services' },
          ].map(({ key, label }) => (
            <div key={key} className="mb-6">
              <label className="block text-gray-700 font-semibold mb-1">{label}</label>
              <textarea
                name={key}
                rows={key === 'jobDevelopment' ? 8 : 4}
                defaultValue={(data[key] as string) || ''}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
          ))}
          <button
            type="submit"
            disabled={Boolean(monthError)}
            className="w-full mt-6 py-3 px-4 bg-green-700 text-white font-semibold rounded-lg shadow-md hover:bg-green-600 transition duration-300 disabled:opacity-50"
          >
            Review & Sign
          </button>
        </form>
      </div>
    </div>
  );
}
