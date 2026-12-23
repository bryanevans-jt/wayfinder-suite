import type { SupabaseClient } from "@supabase/supabase-js";

export type SpreadsheetAssignmentSyncResult = {
  /** Program groups scanned (with an instructor name on the row). */
  processed: number;
  /** Schools that received an updated primary assignment. */
  schoolsUpdated: number;
  /** Spreadsheet instructor names with no Transition Specialist / Instructor profile (ignored). */
  namesIgnored: number;
};

/**
 * School assignments are managed only on the Assignments tab (or the new-school
 * prompt after spreadsheet upload). Spreadsheet instructor names must never
 * create, change, or clear `pre_ets_staff_school_assignments`.
 *
 * Retained as a no-op so older callers fail closed without writing.
 */
export async function syncPreEtsSchoolAssignmentsFromSpreadsheet(
  _admin: SupabaseClient,
  _input: { serviceMonth: string; districtId?: string | null }
): Promise<SpreadsheetAssignmentSyncResult> {
  return { processed: 0, schoolsUpdated: 0, namesIgnored: 0 };
}

/** @deprecated Assignments are no longer synced from spreadsheet instructor names. */
export async function syncPreEtsInstructorsFromProgramGroups(
  _admin: SupabaseClient,
  _input?: { serviceMonth?: string }
): Promise<{
  processed: number;
  matched: number;
  unmatched: Array<{ schoolId: string; groupName: string; instructorName: string }>;
}> {
  return { processed: 0, matched: 0, unmatched: [] };
}

/**
 * @deprecated Spreadsheet instructor names must not change school assignments.
 * Always returns false without writing.
 */
export async function applySpreadsheetInstructorToSchoolIfMatched(
  _admin: SupabaseClient,
  _input: { schoolId: string; instructorName: string | null | undefined }
): Promise<boolean> {
  return false;
}
