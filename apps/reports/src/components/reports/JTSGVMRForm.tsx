'use client';

import { useEffect, useRef, useState } from 'react';
import {
  JTSG_VMR_SERVICE_PROVIDED_OPTIONS,
  mapToJtsgVmrServiceProvided,
} from '@/lib/jtsg-vmr-service-provided';

const RECALL_EXCLUDE = ['SummaryDescriptionofServicesRendered', 'MonthofService'];

interface Props {
  clientName: string;
  esName: string;
  wayfinderClientId?: string | null;
  adHoc?: boolean;
  initialData: Record<string, unknown>;
  onReview: (data: Record<string, unknown>) => void;
  onBack?: () => void;
}

export function JTSGVMRForm({
  clientName,
  esName,
  wayfinderClientId,
  adHoc = false,
  initialData,
  onReview,
  onBack,
}: Props) {
  const formRef = useRef<HTMLFormElement>(null);
  const [data, setData] = useState<Record<string, unknown>>({
    ...initialData,
    ClientName: clientName,
    EmploymentSpecialistName:
      (initialData.EmploymentSpecialistName as string) ||
      (initialData.ESName as string) ||
      esName,
    ServiceProvided: mapToJtsgVmrServiceProvided(
      (initialData.ServiceProvided as string) || ''
    ),
  });
  const [loading, setLoading] = useState(true);
  const [recallMessage, setRecallMessage] = useState('');
  const [reportMonth, setReportMonth] = useState(
    (initialData.MonthofService as string) || new Date().toISOString().slice(0, 7)
  );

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
              const recalledService = mapToJtsgVmrServiceProvided(
                (merged.ServiceProvided as string) || ''
              );
              delete merged.ServiceProvided;
              setData((prev) => ({
                ...merged,
                ...prev,
                ClientName: clientName,
                EmploymentSpecialistName:
                  (prev.EmploymentSpecialistName as string) ||
                  (prev.ESName as string) ||
                  esName,
                // Prefer mapped recall when we do not yet have a Wayfinder service.
                ServiceProvided:
                  mapToJtsgVmrServiceProvided((prev.ServiceProvided as string) || '') ||
                  recalledService ||
                  '',
              }));
              setRecallMessage(
                'Previous report data loaded (except month and services summary).'
              );
            } else {
              setRecallMessage('No previous report found for this client.');
            }
          }

          if (wayfinderClientId) {
            const prefillRes = await fetch(
              `/api/wayfinder/prefill?clientId=${encodeURIComponent(wayfinderClientId)}&month=${encodeURIComponent(reportMonth)}&report=jtsgvmr`
            );
            if (prefillRes.ok) {
              const prefill = await prefillRes.json();
              const wayfinderService = mapToJtsgVmrServiceProvided(
                typeof prefill.serviceProvided === 'string' ? prefill.serviceProvided : ''
              );
              setData((prev) => ({
                ...prev,
                VRCounselor: prefill.counselorName || prev.VRCounselor,
                SummaryDescriptionofServicesRendered:
                  prefill.jobDevelopment || prev.SummaryDescriptionofServicesRendered,
                // Current Wayfinder service is authoritative (blank when not IJP/WRT/Job Coaching).
                ServiceProvided: wayfinderService,
              }));
              if (prefill.jobDevelopment) {
                setRecallMessage((msg) =>
                  msg
                    ? `${msg} Services summary pre-filled from Wayfinder contact logs.`
                    : 'Services summary pre-filled from Wayfinder contact logs.'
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formRef.current) return;
    const formData = new FormData(formRef.current);
    const obj: Record<string, unknown> = {};
    formData.forEach((value, key) => {
      obj[key] = value;
    });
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
          JTSG Vocational Monthly Report
        </h1>
        {recallMessage ? <p className="text-sm text-green-600 mb-4">{recallMessage}</p> : null}
        <form ref={formRef} onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Month of Service</label>
            <input
              type="month"
              name="MonthofService"
              value={reportMonth}
              onChange={(e) => setReportMonth(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Service Provided</label>
            <select
              name="ServiceProvided"
              value={(data.ServiceProvided as string) || ''}
              onChange={(e) =>
                setData((prev) => ({ ...prev, ServiceProvided: e.target.value }))
              }
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-white"
              required
            >
              <option value="">Select service provided</option>
              {JTSG_VMR_SERVICE_PROVIDED_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Client Name</label>
            <input
              type="text"
              name="ClientName"
              value={clientName}
              readOnly
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-gray-100"
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Employment Specialist Name</label>
            <input
              type="text"
              name="EmploymentSpecialistName"
              value={(data.EmploymentSpecialistName as string) || esName}
              onChange={(e) =>
                setData((prev) => ({ ...prev, EmploymentSpecialistName: e.target.value }))
              }
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">VR Counselor</label>
            <input
              type="text"
              name="VRCounselor"
              placeholder="Counselor's full name"
              defaultValue={(data.VRCounselor as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Summary Description of Services Rendered</label>
            <textarea
              name="SummaryDescriptionofServicesRendered"
              rows={8}
              defaultValue={(data.SummaryDescriptionofServicesRendered as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Participant Response</label>
            <textarea
              name="ParticipantResponse"
              rows={4}
              defaultValue={(data.ParticipantResponse as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Areas of Concern</label>
            <textarea
              name="AreasofConcern"
              rows={4}
              defaultValue={(data.AreasofConcern as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Next Steps</label>
            <textarea
              name="NextSteps"
              rows={4}
              defaultValue={(data.NextSteps as string) || ''}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Date</label>
            <input
              type="date"
              name="Date"
              defaultValue={(data.Date as string) || new Date().toISOString().slice(0, 10)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <button
            type="submit"
            className="w-full mt-6 py-3 px-4 bg-green-700 text-white font-semibold rounded-lg shadow-md hover:bg-green-600 transition duration-300"
          >
            Review & Sign
          </button>
        </form>
      </div>
    </div>
  );
}