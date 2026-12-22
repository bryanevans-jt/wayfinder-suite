'use client';

import { useEffect, useRef, useState } from 'react';
import {
  GVRA_SE_2027_EFFECTIVE_MONTH,
  GVRA_SE_2027_MONTH_ERROR,
  isGvraSe2027ServiceMonth,
} from '@/lib/gvra-se-effective';
import {
  MONTHLY_BARRIER_CHECKBOXES,
  MONTHLY_EMPLOYER_ENGAGEMENT_ROW_COUNT,
  MONTHLY_LEARNING_STYLE_CHECKBOXES,
  employerEngagementFormKey,
  responsiblePersonFormKey,
} from '@wayfinder/gvra-se-pdf/fields';
import {
  GVRA_SE_LOCKED_PROVIDER_NAME,
  SE_MONTHLY_2027_DEFAULT_MODEL,
  SE_MONTHLY_2027_MODEL_OPTIONS,
  SE_MONTHLY_2027_RECALL_EXCLUDE,
  modelOptionIsChecked,
} from '@/lib/se-monthly-2027-constants';

const LEARNING_STYLE_LABELS: Record<string, string> = {
  learningStyleVisual: 'Visual / spatial',
  learningStyleVerbal: 'Verbal / linguistic',
  learningStyleLogical: 'Logical / mathematical',
  learningStylePhysical: 'Physical / kinesthetic',
  learningStyleAural: 'Aural / auditory',
  learningStyleSocial: 'Social / interpersonal',
  learningStyleSolitary: 'Solitary / intrapersonal',
  learningStyleNaturalSupport: 'Natural supports',
};

const BARRIER_LABELS: Record<string, string> = {
  barrierChildcare: 'Childcare needs',
  barrierCommunication: 'Communication',
  barrierLegal: 'Current legal troubles',
  barrierEndurance: 'Endurance / work tolerance',
  barrierHousing: 'Housing instability',
  barrierInterpersonal: 'Interpersonal skills',
  barrierInterview: 'Interview skills / fear',
  barrierMobility: 'Mobility',
  barrierCriminalRecord: 'Past criminal record',
  barrierMath: 'Poor math skills',
  barrierReading: 'Poor reading skills',
  barrierSelfCare: 'Self-care',
  barrierSelfDirection: 'Self-direction',
  barrierWaiver: 'Waiver or state funds',
  barrierOther: 'Other (describe below)',
};

const EE_COLUMNS: Array<{
  col: Parameters<typeof employerEngagementFormKey>[1];
  label: string;
}> = [
  { col: 'date', label: 'Date' },
  { col: 'business', label: 'Business' },
  { col: 'contactType', label: 'Type of contact' },
  { col: 'contactPerson', label: 'Contact person' },
  { col: 'infoLearned', label: 'Information learned' },
  { col: 'participantInvolvement', label: 'Participant involvement' },
  { col: 'nextSteps', label: 'Next steps' },
];

function defaultServiceMonth(): string {
  const current = new Date().toISOString().slice(0, 7);
  return current >= GVRA_SE_2027_EFFECTIVE_MONTH ? current : GVRA_SE_2027_EFFECTIVE_MONTH;
}

function stripRecallExcluded(merged: Record<string, unknown>) {
  SE_MONTHLY_2027_RECALL_EXCLUDE.forEach((k) => delete merged[k]);
  for (const key of Object.keys(merged)) {
    if (key.startsWith('eeRow')) delete merged[key];
  }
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
    jobSeekerName: (initialData.jobSeekerName as string) || clientName,
    seSpecialistName: esName,
    seProviderName: GVRA_SE_LOCKED_PROVIDER_NAME,
    // Always open with Traditional selected (not carried from last month).
    model: SE_MONTHLY_2027_DEFAULT_MODEL,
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
          const recallParams = new URLSearchParams({ reportTypeSlug: 'seMonthly2027' });
          if (wayfinderClientId) {
            recallParams.set('wayfinderClientId', wayfinderClientId);
          } else {
            recallParams.set('clientId', clientName.toLowerCase().replace(/\s/g, ''));
          }
          const recallRes = await fetch(`/api/reports/recall?${recallParams}`);
          if (recallRes.ok) {
            const recalled = await recallRes.json();
            if (recalled && Object.keys(recalled).length > 0) {
              const merged = { ...recalled } as Record<string, unknown>;
              stripRecallExcluded(merged);
              setData((prev) => ({
                ...merged,
                ...prev,
                jobSeekerName: (prev.jobSeekerName as string) || clientName,
                seSpecialistName: (prev.seSpecialistName as string) || esName,
                seProviderName: GVRA_SE_LOCKED_PROVIDER_NAME,
                model: SE_MONTHLY_2027_DEFAULT_MODEL,
              }));
              setRecallMessage(
                'Previous report data loaded (month-specific hours, dates, job development, and employer contacts excluded).'
              );
            } else {
              setRecallMessage('No previous report found for this client.');
            }
          }

          if (wayfinderClientId && isGvraSe2027ServiceMonth(reportMonth)) {
            const prefillRes = await fetch(
              `/api/wayfinder/prefill?clientId=${encodeURIComponent(wayfinderClientId)}&month=${encodeURIComponent(reportMonth)}&report=seMonthly2027`
            );
            if (prefillRes.ok) {
              const prefill = (await prefillRes.json()) as Record<string, unknown>;
              setData((prev) => ({
                ...prev,
                counselorName: prefill.counselorName || prev.counselorName,
                employmentGoal: prefill.employmentGoal || prev.employmentGoal,
                dateRangeCovers: prefill.dateRangeCovers || prev.dateRangeCovers,
                dateReportSubmitted: prefill.dateReportSubmitted || prev.dateReportSubmitted,
                totalBillableHours: prefill.totalBillableHours || prev.totalBillableHours,
                directHours: prefill.directHours || prev.directHours,
                hoursOfCoaching: prefill.hoursOfCoaching || prev.hoursOfCoaching,
                indirectHours: prefill.indirectHours || prev.indirectHours,
                remainingHours: prefill.remainingHours || prev.remainingHours,
                currentAuthNumber: prefill.currentAuthNumber || prev.currentAuthNumber,
                currentSePhase: prefill.currentSePhase || prev.currentSePhase,
                jobDevelopment: prefill.jobDevelopment || prev.jobDevelopment,
                ...Object.fromEntries(
                  Object.entries(prefill).filter(
                    ([key]) => key.startsWith('eeRow') && prefill[key]
                  )
                ),
              }));
              if (prefill.jobDevelopment) {
                setRecallMessage((msg) =>
                  msg
                    ? `${msg} Wayfinder prefill applied for this service month.`
                    : 'Wayfinder prefill applied for this service month.'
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
    const obj: Record<string, unknown> = { ...data };
    const modelValues: string[] = [];
    formData.forEach((value, key) => {
      if (key === 'model') {
        modelValues.push(value as string);
        return;
      }
      obj[key] = value;
    });
    for (const key of Object.keys(MONTHLY_LEARNING_STYLE_CHECKBOXES)) {
      obj[key] = formData.has(key);
    }
    for (const key of Object.keys(MONTHLY_BARRIER_CHECKBOXES)) {
      obj[key] = formData.has(key);
    }
    if (modelValues.length) obj.model = modelValues.join(', ');
    obj.month = reportMonth;
    obj.seProviderName = GVRA_SE_LOCKED_PROVIDER_NAME;
    obj.seSpecialistName = (obj.seSpecialistName as string) || esName;
    if (!obj.hoursOfCoaching && obj.directHours) {
      obj.hoursOfCoaching = obj.directHours;
    }
    onReview(obj);
  };

  const str = (key: string) => String(data[key] ?? '');

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-green-700" />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center min-h-screen bg-gray-50 p-4">
      <div className="bg-white p-8 rounded-2xl shadow-lg w-full max-w-4xl mt-10">
        {onBack ? (
          <button type="button" onClick={onBack} className="text-sm text-gray-500 hover:text-green-600 mb-4">
            ← Back
          </button>
        ) : null}
        <h1 className="text-3xl font-bold mb-4 text-center text-green-800">
          GVRA SE Monthly Report 2027
        </h1>
        <p className="text-sm text-gray-600 mb-4 text-center">
          Service months from January 2027 onward. Participant and completer names stay editable; provider name is fixed.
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
            <div className="flex flex-col sm:flex-row flex-wrap gap-2">
              {SE_MONTHLY_2027_MODEL_OPTIONS.map((m) => (
                <label key={m} className="flex items-center">
                  <input
                    type="checkbox"
                    name="model"
                    value={m}
                    defaultChecked={modelOptionIsChecked(data.model, m)}
                    className="form-checkbox text-green-600 rounded-md"
                  />
                  <span className="ml-2">{m}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                defaultValue={str('dateReportSubmitted') || new Date().toISOString().slice(0, 10)}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-gray-700 font-semibold mb-1">Participant name</label>
              <input
                type="text"
                name="jobSeekerName"
                value={str('jobSeekerName') || clientName}
                onChange={(e) => setData((p) => ({ ...p, jobSeekerName: e.target.value }))}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-gray-700 font-semibold mb-1">Counselor&apos;s name</label>
              <input
                type="text"
                name="counselorName"
                defaultValue={str('counselorName')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-gray-700 font-semibold mb-1">SE specialist (completer)</label>
              <input
                type="text"
                name="seSpecialistName"
                value={str('seSpecialistName') || esName}
                onChange={(e) => setData((p) => ({ ...p, seSpecialistName: e.target.value }))}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-gray-700 font-semibold mb-1">SE provider (locked)</label>
              <input
                type="text"
                name="seProviderName"
                value={GVRA_SE_LOCKED_PROVIDER_NAME}
                readOnly
                className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-gray-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-gray-700 font-semibold mb-1">Employment goal</label>
            <input
              type="text"
              name="employmentGoal"
              defaultValue={str('employmentGoal')}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>

          <div>
            <label className="block text-gray-700 font-semibold mb-1">Date range report covers</label>
            <input
              type="text"
              name="dateRangeCovers"
              defaultValue={str('dateRangeCovers')}
              placeholder="MM/DD/YYYY - MM/DD/YYYY"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { key: 'totalBillableHours', label: 'Total billable hours' },
              { key: 'hoursOfCoaching', label: 'Direct hours' },
              { key: 'indirectHours', label: 'Indirect hours' },
              { key: 'remainingHours', label: 'Remaining hours on authorization' },
            ].map(({ key, label }) => (
              <div key={key}>
                <label className="block text-gray-700 font-semibold mb-1 text-sm">{label}</label>
                <input
                  type="text"
                  name={key}
                  defaultValue={str(key)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-gray-700 font-semibold mb-1">Current authorization number</label>
              <input
                type="text"
                name="currentAuthNumber"
                defaultValue={str('currentAuthNumber')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-gray-700 font-semibold mb-1">Current SE phase</label>
              <input
                type="text"
                name="currentSePhase"
                defaultValue={str('currentSePhase')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
            </div>
          </div>

          <div className="border border-gray-200 rounded-lg p-4">
            <h3 className="text-lg font-semibold mb-2">Responsible persons</h3>
            <div className="space-y-2">
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <input
                  key={n}
                  type="text"
                  name={responsiblePersonFormKey(n)}
                  defaultValue={str(responsiblePersonFormKey(n))}
                  placeholder={`Line ${n}`}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              ))}
            </div>
          </div>

          <div className="border border-gray-200 rounded-lg p-4">
            <h3 className="text-lg font-semibold mb-2">Learning style</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
              {Object.keys(MONTHLY_LEARNING_STYLE_CHECKBOXES).map((key) => (
                <label key={key} className="flex items-center text-sm">
                  <input
                    type="checkbox"
                    name={key}
                    defaultChecked={data[key] === true || data[key] === 'on'}
                    className="form-checkbox text-green-600 rounded-md"
                  />
                  <span className="ml-2">{LEARNING_STYLE_LABELS[key] ?? key}</span>
                </label>
              ))}
            </div>
            <label className="block text-gray-700 font-semibold mb-1 text-sm">Description</label>
            <textarea
              name="learningStyle"
              rows={3}
              defaultValue={str('learningStyle')}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            />
          </div>

          <div className="border border-gray-200 rounded-lg p-4 overflow-x-auto">
            <h3 className="text-lg font-semibold mb-2">Employer engagement</h3>
            <p className="text-xs text-gray-500 mb-3">Prefilled from Wayfinder when available; all cells editable.</p>
            <table className="min-w-full text-sm border-collapse">
              <thead>
                <tr className="bg-gray-50">
                  {EE_COLUMNS.map((c) => (
                    <th key={c.col} className="border px-2 py-1 text-left font-medium">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: MONTHLY_EMPLOYER_ENGAGEMENT_ROW_COUNT }, (_, i) => i + 1).map(
                  (row) => (
                    <tr key={row}>
                      {EE_COLUMNS.map(({ col }) => {
                        const field = employerEngagementFormKey(row, col);
                        return (
                          <td key={field} className="border p-1">
                            <input
                              type="text"
                              name={field}
                              defaultValue={str(field)}
                              className="w-full min-w-[7rem] px-1 py-1 border border-gray-200 rounded"
                            />
                          </td>
                        );
                      })}
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>

          {[
            { key: 'medicalConsiderations', label: 'Medical considerations', rows: 4, req: true },
            { key: 'behavioralHealthConsiderations', label: 'Behavioral health considerations', rows: 4, req: true },
            { key: 'sensory', label: 'Sensory', rows: 3, req: true },
            { key: 'assistiveTechnology', label: 'Assistive technology / accommodations', rows: 3, req: true },
            { key: 'releaseOfInformation', label: 'Disclosure / release of information', rows: 3, req: true },
            { key: 'selfAdvocacy', label: 'Self-advocacy', rows: 3, req: true },
            { key: 'jobDevelopment', label: 'Job development narrative', rows: 8, req: true },
            { key: 'ongoingSupports', label: 'On-going supports & follow-up', rows: 4, req: true },
          ].map(({ key, label, rows, req }) => (
            <div key={key}>
              <label className="block text-gray-700 font-semibold mb-1">{label}</label>
              <textarea
                name={key}
                rows={rows}
                defaultValue={str(key)}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required={req}
              />
            </div>
          ))}

          <div className="border border-gray-200 rounded-lg p-4">
            <h3 className="text-lg font-semibold mb-2">Potential barriers</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
              {Object.keys(MONTHLY_BARRIER_CHECKBOXES).map((key) => (
                <label key={key} className="flex items-center text-sm">
                  <input
                    type="checkbox"
                    name={key}
                    defaultChecked={data[key] === true || data[key] === 'on'}
                    className="form-checkbox text-green-600 rounded-md"
                  />
                  <span className="ml-2">{BARRIER_LABELS[key] ?? key}</span>
                </label>
              ))}
            </div>
            <label className="block text-gray-700 font-semibold mb-1 text-sm">Other barriers (narrative)</label>
            <textarea
              name="potentialBarriers"
              rows={3}
              defaultValue={str('potentialBarriers')}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg mb-3"
              required
            />
            <label className="block text-gray-700 font-semibold mb-1 text-sm">Plan or strategies to assist with barriers</label>
            <textarea
              name="barriersPlan"
              rows={3}
              defaultValue={str('barriersPlan')}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 gap-4">
            <div>
              <label className="block text-gray-700 font-semibold mb-1">Name of extended service provider / person</label>
              <input
                type="text"
                name="extendedProvider"
                defaultValue={str('extendedProvider')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-gray-700 font-semibold mb-1">
                How supports are transitioning from SE provider to extended support(s)
              </label>
              <textarea
                name="extendedServices"
                rows={4}
                defaultValue={str('extendedServices')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-gray-700 font-semibold mb-1">
                Expiration date of ID, driver&apos;s license, or visa
              </label>
              <input
                type="text"
                name="expirationId"
                defaultValue={str('expirationId')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
            </div>
          </div>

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