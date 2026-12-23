/** Default Google Drive folder for Intake Forms (.Intake Forms). */
export const DEFAULT_INTAKE_FORMS_FOLDER_ID = '1LDgqC9X3sT_q_9lU2uD4lMWNWv91XNFt';

/**
 * Service options for Intake Forms — based on the app's existing service list.
 * Always use the full name "Individual Job Placement" (never "IJP").
 */
export const INTAKE_SERVICE_OPTIONS = [
  { value: 'Job Development', label: 'SE - Job Development' },
  { value: 'Training / OS 1', label: 'SE - Training / OS 1' },
  { value: 'Training / OS 2', label: 'SE - Training / OS 2' },
  { value: 'Stabilization / ES', label: 'SE - Stabilization / ES' },
  { value: 'Work Readiness Training', label: 'Work Readiness Training' },
  { value: 'Individual Job Placement', label: 'Individual Job Placement' },
  { value: 'CWAT', label: 'CWAT' },
  { value: 'Job Coaching', label: 'Job Coaching (Service)' },
  { value: 'Work Evaluation', label: 'Work Evaluation' },
] as const;

export type IntakeService = (typeof INTAKE_SERVICE_OPTIONS)[number]['value'];

export const INTAKE_ACCEPTED_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'jpg',
  'jpeg',
  'png',
  'heic',
] as const;

export const INTAKE_ACCEPT_ATTR =
  '.pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,application/pdf,image/jpeg,image/png,image/heic,image/heif';

export function sanitizeDriveFilename(value: string): string {
  return value.replace(/[/\\:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim() || 'Unknown';
}

/** Filename: Client Name - Service - Intake - Specialist Name - YYYY-MM-DD.pdf */
export function buildIntakeFilename(
  clientName: string,
  service: string,
  specialistName: string,
  date: string
): string {
  return (
    [
      sanitizeDriveFilename(clientName),
      sanitizeDriveFilename(service),
      'Intake',
      sanitizeDriveFilename(specialistName),
      date,
    ].join(' - ') + '.pdf'
  );
}

export function getIntakeFormsFolderId(adminFolderId?: string | null): string {
  return (
    process.env.INTAKE_FORMS_DRIVE_FOLDER_ID?.trim() ||
    adminFolderId?.trim() ||
    DEFAULT_INTAKE_FORMS_FOLDER_ID
  );
}

/** Display label for service stage keys (spell out Individual Job Placement). */
export function formatServiceStageLabel(stage: string): string {
  if (stage === 'IJP') return 'Individual Job Placement';
  return stage;
}
