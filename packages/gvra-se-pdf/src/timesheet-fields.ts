/** Official GVRA SE Time Sheet (01.2027) AcroForm field name helpers.
 * Browser-safe: no Node filesystem imports. */

/** Row payload shared by fill + UI review (kept free of Node APIs). */
export type GvraSeTimesheetEntry = {
  /** Service date YYYY-MM-DD */
  serviceDate: string;
  startTime?: string | null;
  endTime?: string | null;
  /** Duration minutes (preferred for hours column). */
  durationMinutes?: number | null;
  /** In Community yes/no; null/undefined leaves unchecked. */
  inCommunity?: boolean | null;
  /** True → Direct; false → Indirect; null → leave both unchecked. */
  isDirect?: boolean | null;
  /** GVRA activity category slugs. */
  categories?: string[] | null;
  otherDescription?: string | null;
};

/** In Community radio group name for row 1..30 (odd official names). */
export const IN_COMMUNITY_FIELD_BY_ROW: Record<number, string> = {
  1: "undefined",
  2: "undefined_3",
  3: "undefined_6",
  4: "undefined_9",
  5: "undefined_12",
  6: "undefined_15",
  7: "undefined_18",
  8: "undefined_21",
  9: "undefined_24",
  10: "undefined_27",
  11: "undefined_30",
  12: "undefined_33",
  13: "undefined_36",
  14: "undefined_39",
  15: "undefined_42",
  16: "undefined_45",
  17: "undefined_48",
  18: "undefined_51",
  19: "undefined_54",
  20: "undefined_57",
  21: "undefined_60",
  22: "undefined_63",
  23: "undefined_66",
  24: "undefined_69",
  25: "undefined_72",
  26: "undefined_75",
  27: "undefined_78",
  28: "undefined_81",
  29: "undefined_84",
  30: "undefined_86",
};

/** Activity checkbox field prefixes keyed by our stable category slugs. */
export const ACTIVITY_FIELD_PREFIX: Record<string, string> = {
  resume_building: "Resume building",
  interview_prep: "Interviewprep",
  applications: "Applications",
  discovery: "Discovery",
  employer_engagement: "Employer Engagement",
  job_coaching: "Job Coaching",
  extended_support_coordination: "Extended Support Coordination",
  admin: "Admin",
  other: "Other",
};

/** Base form holds 30 entry slots; page 6 is rows 23–27 (5 rows). */
export const TIMESHEET_BASE_ROW_CAPACITY = 30;
export const TIMESHEET_OVERFLOW_ROWS_PER_PAGE = 5;
/** 0-based page index of the overflow template page (rows 23–27). */
export const TIMESHEET_OVERFLOW_TEMPLATE_PAGE_INDEX = 5;

export function dateFieldName(row: number): string {
  if (row === 30) return "Text130";
  return `Date_${row}`;
}

export function startTimeFieldName(row: number): string {
  if (row === 30) return "Text131";
  return `start time_${row}`;
}

export function endTimeFieldName(row: number): string {
  if (row === 30) return "Text132";
  return `end time_${row}`;
}

export function totalHoursFieldName(row: number): string {
  if (row === 30) return "Text133";
  // Official form capitalizes these two inconsistently.
  if (row === 9 || row === 13) return `Total hours_${row}`;
  return `total hours_${row}`;
}

export function otherDescriptionFieldName(row: number): string | null {
  const candidates = [
    `other description_${row}`,
    `Other description_${row}`,
    `Other Description_${row}`,
  ];
  // Caller tries each; we return the preferred lookup order via array helper.
  return candidates[0] ?? null;
}

export function otherDescriptionFieldCandidates(row: number): string[] {
  return [
    `other description_${row}`,
    `Other description_${row}`,
    `Other Description_${row}`,
  ];
}

export function activityCheckboxName(categorySlug: string, row: number): string | null {
  const prefix = ACTIVITY_FIELD_PREFIX[categorySlug];
  if (!prefix) return null;
  return `${prefix}_${row}`;
}

export function directCheckboxName(row: number): string {
  return `Direct_${row}`;
}

export function indirectCheckboxName(row: number): string {
  return `Indirect_${row}`;
}

export function inCommunityFieldName(row: number): string | null {
  if (IN_COMMUNITY_FIELD_BY_ROW[row]) return IN_COMMUNITY_FIELD_BY_ROW[row]!;
  // Overflow copies rename page-6 groups to InCommunity_${absoluteRow}.
  if (row > TIMESHEET_BASE_ROW_CAPACITY) return `InCommunity_${row}`;
  return null;
}

/**
 * How many extra copies of page 6 are needed for entryCount rows.
 * Base form holds 30; each overflow page adds 5 rows.
 */
export function overflowPageCountForEntries(entryCount: number): number {
  if (entryCount <= TIMESHEET_BASE_ROW_CAPACITY) return 0;
  const extra = entryCount - TIMESHEET_BASE_ROW_CAPACITY;
  return Math.ceil(extra / TIMESHEET_OVERFLOW_ROWS_PER_PAGE);
}

/**
 * Map overflow slot (0-based within a copied page) + copy index → absolute row number.
 * Copy 0 uses rows 31–35, copy 1 uses 36–40, etc.
 */
export function overflowAbsoluteRow(copyIndex: number, slot0to4: number): number {
  return (
    TIMESHEET_BASE_ROW_CAPACITY +
    copyIndex * TIMESHEET_OVERFLOW_ROWS_PER_PAGE +
    slot0to4 +
    1
  );
}

/** Template row numbers on page 6. */
export const PAGE6_TEMPLATE_ROWS = [23, 24, 25, 26, 27] as const;

/**
 * Build a rename map for fields on a duplicated page-6 copy.
 * Template rows 23–27 become absolute rows for that copy.
 */
export function buildPage6RenameMap(copyIndex: number): Map<string, string> {
  const map = new Map<string, string>();
  const absRows = PAGE6_TEMPLATE_ROWS.map((_, slot) =>
    overflowAbsoluteRow(copyIndex, slot)
  );

  for (let slot = 0; slot < PAGE6_TEMPLATE_ROWS.length; slot++) {
    const from = PAGE6_TEMPLATE_ROWS[slot]!;
    const to = absRows[slot]!;

    map.set(dateFieldName(from), dateFieldName(to));
    map.set(startTimeFieldName(from), startTimeFieldName(to));
    map.set(endTimeFieldName(from), endTimeFieldName(to));
    map.set(totalHoursFieldName(from), totalHoursFieldName(to));
    map.set(directCheckboxName(from), directCheckboxName(to));
    map.set(indirectCheckboxName(from), indirectCheckboxName(to));

    const fromIc = inCommunityFieldName(from);
    if (fromIc) {
      // Overflow In Community groups get stable unique names.
      map.set(fromIc, `InCommunity_${to}`);
    }

    for (const slug of Object.keys(ACTIVITY_FIELD_PREFIX)) {
      const fromAct = activityCheckboxName(slug, from);
      const toAct = activityCheckboxName(slug, to);
      if (fromAct && toAct) map.set(fromAct, toAct);
    }

    for (const cand of otherDescriptionFieldCandidates(from)) {
      // Prefer matching case variant → Other Description_${to}
      map.set(cand, `Other Description_${to}`);
    }
  }

  // Per-page chrome on the template page-6 copy.
  map.set("Page Number_6", `Page Number_ov${copyIndex + 1}`);
  map.set("Total Pages_6", `Total Pages_ov${copyIndex + 1}`);

  return map;
}

export function formatHoursFromMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  const hours = minutes / 60;
  // Prefer concise decimals (0.25, 0.5, 1, 1.5).
  const rounded = Math.round(hours * 100) / 100;
  return String(rounded);
}

export function formatDisplayDate(ymd: string | null | undefined): string {
  const raw = (ymd ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return (ymd ?? "").trim();
  const [y, m, d] = raw.split("-");
  return `${m}/${d}/${y}`;
}

export function formatSignatureDate(isoOrYmd: string | null | undefined): string {
  const raw = (isoOrYmd ?? "").trim();
  if (!raw) return "";
  // Prefer calendar date only (no clock time on the page).
  const ymd = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return formatDisplayDate(ymd);
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return "";
  const dt = new Date(parsed);
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  const yyyy = String(dt.getFullYear());
  return `${mm}/${dd}/${yyyy}`;
}
