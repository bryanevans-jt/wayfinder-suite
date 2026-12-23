'use client';

import { useRef, useState } from 'react';
import {
  INTAKE_ACCEPT_ATTR,
  INTAKE_ACCEPTED_EXTENSIONS,
  INTAKE_SERVICE_OPTIONS,
} from '@/lib/intake';
import { prepareIntakeUpload } from '@/lib/intake-client-pdf';

interface Props {
  user: { email: string; displayName: string };
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onBack?: () => void;
}

function getExt(name: string): string {
  return name.split('.').pop()?.toLowerCase() || '';
}

export function IntakeForm({ user, onSuccess, onError, onBack }: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [clientName, setClientName] = useState('');
  const [service, setService] = useState('');
  const [date, setDate] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [statusText, setStatusText] = useState('');

  const specialistName = user.displayName || user.email;

  const addFiles = (incoming: FileList | null) => {
    if (!incoming?.length) return;
    const next: File[] = [];
    const invalid: string[] = [];
    for (const file of Array.from(incoming)) {
      const ext = getExt(file.name);
      if (!INTAKE_ACCEPTED_EXTENSIONS.includes(ext as (typeof INTAKE_ACCEPTED_EXTENSIONS)[number])) {
        invalid.push(file.name);
        continue;
      }
      next.push(file);
    }
    if (invalid.length) {
      onError(
        `Unsupported file type(s): ${invalid.join(', ')}. Use PDF, Word, JPG, PNG, or HEIC.`
      );
    }
    if (next.length) {
      setFiles((prev) => [...prev, ...next]);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const moveFile = (index: number, direction: -1 | 1) => {
    setFiles((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!clientName.trim()) {
      onError('Please enter the client name.');
      return;
    }
    if (!service) {
      onError('Please select a service.');
      return;
    }
    if (!date) {
      onError('Please enter the intake date.');
      return;
    }
    if (files.length === 0) {
      onError('Please upload at least one file.');
      return;
    }

    setSubmitting(true);
    setStatusText('Preparing files…');
    try {
      const { mergedPdf, docFiles } = await prepareIntakeUpload(files);
      setStatusText('Uploading…');

      const formData = new FormData();
      formData.append('clientName', clientName.trim());
      formData.append('service', service);
      formData.append('date', date);
      formData.append('specialistName', specialistName);
      if (mergedPdf) formData.append('mergedPdf', mergedPdf);
      for (const doc of docFiles) {
        formData.append('docs', doc);
      }

      const res = await fetch('/api/reports/intake', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed');
      onSuccess(
        data.message ||
          'Intake form submitted successfully! You will receive a confirmation email with the PDF attached.'
      );
    } catch (err) {
      onError(`An error occurred: ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
      setStatusText('');
    }
  };

  return (
    <div className="flex flex-col items-center min-h-screen bg-gray-50 p-4">
      <div className="bg-white p-8 rounded-2xl shadow-lg w-full max-w-2xl mt-10">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="text-sm text-gray-500 hover:text-green-600 mb-4"
          >
            ← Back to report types
          </button>
        ) : null}
        <h1 className="text-3xl font-bold mb-2 text-center text-green-800">Intake Forms</h1>
        <p className="text-gray-600 mb-6 text-center">
          Upload intake paperwork for any service. Photos and documents are combined into one PDF
          and saved to Google Drive.
        </p>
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
            <label className="block text-gray-700 font-semibold mb-1">Service</label>
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            >
              <option value="">Select a service...</option>
              {INTAKE_SERVICE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">
              Team Member / Specialist Name
            </label>
            <input
              type="text"
              value={specialistName}
              readOnly
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-gray-100"
            />
          </div>
          <div>
            <label className="block text-gray-700 font-semibold mb-1">File Upload</label>
            <p className="text-sm text-gray-500 mb-2">
              PDF, Word (.doc/.docx), JPG, PNG, or HEIC. You can select multiple photos — they are
              combined into one PDF in the order listed below.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept={INTAKE_ACCEPT_ATTR}
              multiple
              onChange={(e) => addFiles(e.target.files)}
              className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-green-50 file:text-green-700 hover:file:bg-green-100"
            />
            {files.length > 0 && (
              <ul className="mt-3 space-y-2">
                {files.map((file, index) => (
                  <li
                    key={`${file.name}-${file.size}-${index}`}
                    className="flex items-center gap-2 text-sm bg-gray-50 border border-gray-200 rounded-lg px-3 py-2"
                  >
                    <span className="flex-1 truncate text-gray-700">
                      {index + 1}. {file.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => moveFile(index, -1)}
                      disabled={index === 0 || submitting}
                      className="px-2 py-1 text-gray-600 hover:text-green-700 disabled:opacity-30"
                      aria-label="Move up"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => moveFile(index, 1)}
                      disabled={index === files.length - 1 || submitting}
                      className="px-2 py-1 text-gray-600 hover:text-green-700 disabled:opacity-30"
                      aria-label="Move down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFile(index)}
                      disabled={submitting}
                      className="px-2 py-1 text-red-600 hover:text-red-700 disabled:opacity-30"
                      aria-label="Remove"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-6 py-3 px-4 bg-green-700 text-white font-semibold rounded-lg shadow-md hover:bg-green-600 transition duration-300 disabled:opacity-70 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {submitting ? (
              <>
                <span className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent" />
                {statusText || 'Submitting...'}
              </>
            ) : (
              'Submit Intake Form'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
