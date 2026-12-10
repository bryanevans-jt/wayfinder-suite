// Supported Employment stages - trigger Missing/Overdue Reports check
export const SUPPORTED_EMPLOYMENT_STAGES = [
  'Job Development',
  'Training / OS 1',
  'Training / OS 2',
  'Stabilization / ES',
] as const;

export type SupportedEmploymentStage = (typeof SUPPORTED_EMPLOYMENT_STAGES)[number];

export const ALL_VPR_SERVICE_STAGES = [
  'Job Development',
  'Training / OS 1',
  'Training / OS 2',
  'Stabilization / ES',
  'Work Readiness Training',
  'IJP',
  'CWAT',
  'Job Coaching',
  'Work Evaluation',
] as const;

export const SUPERADMIN_EMAIL = 'bryan.evans@thejoshuatree.org';
export const ORG_DOMAIN = 'thejoshuatree.org';
export const FROM_EMAIL = 'noreply@thejoshuatree.org';

/**
 * Monthly report deadlines (America/New_York), for reporting month M:
 * - KPI / on-time: end of the 5th of M+1
 * - Submission still allowed through end of the 10th of M+1 (do not block in that window)
 * - Missing-report cron: 5th (~3 PM ET); overdue-report cron: 6th (~3 PM ET)
 */
export const MONTHLY_REPORT_KPI_ON_TIME_DAY = 5;
/** Inclusive last calendar day of M+1 when a report for M may still be submitted. */
export const MONTHLY_REPORT_SUBMISSION_CLOSE_DAY = 10;

/** @deprecated Prefer MONTHLY_REPORT_SUBMISSION_CLOSE_DAY — kept for call sites using the old name. */
export const GVRA_DEADLINE_DAY = MONTHLY_REPORT_SUBMISSION_CLOSE_DAY;
/** End-of-day close uses 23:59 ET; legacy 17:01 stamp remains for due_at display continuity. */
export const GVRA_DEADLINE_HOUR = 17;
export const GVRA_DEADLINE_MINUTE = 1;

/** Internal overdue alert email/notification (vercel cron: 6th at 19:00 UTC ≈ 3:00 PM EDT). */
export const OVERDUE_ALERT_DAY = 6;
export const OVERDUE_ALERT_HOUR = 15;
export const OVERDUE_ALERT_MINUTE = 0;
