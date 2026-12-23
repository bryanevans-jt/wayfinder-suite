import type { SupabaseClient } from "@supabase/supabase-js";
import { isInstructorRole, isEsRole, isTransitionSpecialistRole, normalizeRole } from "./roles";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "./staff-time-clock-shared";

export type PreEtsSchoolInstructor = {
  userId: string;
  fullName: string | null;
};

/**
 * Service months on or after this date use Assignments-tab instructors for
 * Schools & groups (current/future) and stamp `pre_ets_program_groups.instructor_name`
 * as the per-month record. Months before this stay frozen worksheet text.
 */
export const PRE_ETS_ASSIGNMENT_INSTRUCTOR_RECORD_FROM = "2027-01-01";

/** Normalize a service month to YYYY-MM-01 for comparisons. */
export function normalizePreEtsAssignmentServiceMonthKey(month: string): string {
  const trimmed = month.trim();
  if (/^\d{4}-\d{2}$/.test(trimmed)) return `${trimmed}-01`;
  return trimmed.slice(0, 10);
}

/** True for Oct–Dec 2026 (and any earlier month): keep stored worksheet instructor text. */
export function preEtsServiceMonthUsesFrozenWorksheetInstructor(
  serviceMonth: string
): boolean {
  return (
    normalizePreEtsAssignmentServiceMonthKey(serviceMonth) <
    PRE_ETS_ASSIGNMENT_INSTRUCTOR_RECORD_FROM
  );
}

/**
 * Current Pre-ETS service month as YYYY-MM-01 in America/New_York.
 * Using Eastern avoids treating a month as "past" hours early on its last evening.
 */
export function currentPreEtsServiceMonthKey(now = new Date()): string {
  const ymd = localDateStringInTz(now, STAFF_CLOCK_TIMEZONE);
  return `${ymd.slice(0, 7)}-01`;
}

/**
 * True when `pre_ets_program_groups.instructor_name` for this service month must not be
 * rewritten: every month before Jan 2027, and any Jan-2027-or-later month that is already
 * past relative to the America/New_York current service month.
 */
export function preEtsProgramGroupInstructorRecordIsFrozen(
  serviceMonth: string,
  asOf: Date = new Date()
): boolean {
  const month = normalizePreEtsAssignmentServiceMonthKey(serviceMonth);
  if (month < PRE_ETS_ASSIGNMENT_INSTRUCTOR_RECORD_FROM) return true;
  return month < currentPreEtsServiceMonthKey(asOf);
}

/**
 * Whether an existing program group's instructor_name may be rewritten (import update,
 * label edit, assignment stamp). Inserts of brand-new groups may still set an initial value.
 */
export function mayRewritePreEtsProgramGroupInstructorName(
  serviceMonth: string,
  asOf: Date = new Date()
): boolean {
  return !preEtsProgramGroupInstructorRecordIsFrozen(serviceMonth, asOf);
}

/**
 * Earliest service month whose program-group `instructor_name` may be rewritten when
 * an Assignments-tab (or new-school prompt) primary changes. Past months and all
 * months before January 2027 are never updated.
 */
export function preEtsAssignmentInstructorPropagateFromMonth(
  asOf: Date = new Date()
): string {
  const current = currentPreEtsServiceMonthKey(asOf);
  return current < PRE_ETS_ASSIGNMENT_INSTRUCTOR_RECORD_FROM
    ? PRE_ETS_ASSIGNMENT_INSTRUCTOR_RECORD_FROM
    : current;
}

/**
 * Schools & groups Instructor column:
 * - before Jan 2027: stored `instructor_name` (including blanks)
 * - Jan 2027+ past months: stored `instructor_name` snapshot
 * - Jan 2027+ current/future: Assignments-tab primary name (blank if unassigned)
 */
export function resolvePreEtsPipelineInstructorDisplay(input: {
  serviceMonth: string;
  storedInstructorName: string | null | undefined;
  assignmentInstructorName: string | null | undefined;
  asOf?: Date;
}): string | null {
  const month = normalizePreEtsAssignmentServiceMonthKey(input.serviceMonth);
  const stored = input.storedInstructorName ?? null;
  const asOf = input.asOf ?? new Date();

  if (preEtsProgramGroupInstructorRecordIsFrozen(month, asOf)) {
    return stored;
  }

  const assigned = (input.assignmentInstructorName ?? "").trim();
  return assigned || null;
}

/**
 * Write the school's current primary instructor display name onto program groups for
 * the current service month and future months (never before Jan 2027 or past months).
 */
export async function propagatePreEtsAssignmentInstructorToProgramGroups(
  admin: SupabaseClient,
  input: {
    schoolId: string;
    instructorName: string | null;
    asOf?: Date;
  }
): Promise<void> {
  const fromMonth = preEtsAssignmentInstructorPropagateFromMonth(input.asOf);
  const { error } = await admin
    .from("pre_ets_program_groups")
    .update({ instructor_name: input.instructorName })
    .eq("school_id", input.schoolId)
    .gte("service_month", fromMonth);
  if (error) throw new Error(error.message);
}

/** Active staff roles eligible for the Assignments-tab instructor picker. */
export const PRE_ETS_ASSIGNMENT_PICKER_ROLES = [
  "transition_specialist",
  "instructor",
  "supervisor",
] as const;

export type PreEtsAssignmentPickerRole = (typeof PRE_ETS_ASSIGNMENT_PICKER_ROLES)[number];

export function isPreEtsAssignmentPickerRole(
  role: string | null | undefined
): role is PreEtsAssignmentPickerRole {
  const r = normalizeRole(role);
  return (PRE_ETS_ASSIGNMENT_PICKER_ROLES as readonly string[]).includes(r);
}

/** School IDs an instructor/ES may access when assignments exist; null = unrestricted. */
export async function loadPreEtsAssignedSchoolIds(
  admin: SupabaseClient,
  userId: string,
  role: string | null | undefined
): Promise<string[] | null> {
  const r = normalizeRole(role);
  if (!isInstructorRole(r) && !isTransitionSpecialistRole(r) && !isEsRole(r)) {
    return null;
  }

  const { data } = await admin
    .from("pre_ets_staff_school_assignments")
    .select("school_id")
    .eq("user_id", userId);

  if (!data?.length) return null;
  return [...new Set(data.map((row) => row.school_id as string))];
}

export function schoolAllowed(
  schoolId: string | null | undefined,
  allowedSchoolIds: string[] | null
): boolean {
  if (!allowedSchoolIds || !schoolId) return true;
  return allowedSchoolIds.includes(schoolId);
}

const ASSIGNMENT_ROLE_PRIORITY = ["primary", "co_instructor", "supervisor"] as const;

function profileFullName(
  profile: { full_name: string | null } | { full_name: string | null }[] | null | undefined
): string | null {
  if (!profile) return null;
  return Array.isArray(profile) ? profile[0]?.full_name ?? null : profile.full_name ?? null;
}

function assignmentRoleRank(role: string): number {
  const idx = (ASSIGNMENT_ROLE_PRIORITY as readonly string[]).indexOf(role);
  return idx === -1 ? ASSIGNMENT_ROLE_PRIORITY.length : idx;
}

export type PreEtsAssignmentInstructorRow = {
  schoolId: string;
  userId: string;
  assignmentRole: string;
  fullName: string | null;
};

export type PreEtsSchoolAssignmentInstructors = {
  primaryUserId: string | null;
  instructorNames: string[];
};

/**
 * Display names for a school's Assignments-tab mapping (primary, then co, then supervisor).
 * Dedupes by user id so one person with multiple roles appears once.
 */
export function instructorNamesFromAssignmentRows(
  rows: PreEtsAssignmentInstructorRow[]
): string[] {
  const sorted = [...rows].sort((a, b) => {
    const roleDiff = assignmentRoleRank(a.assignmentRole) - assignmentRoleRank(b.assignmentRole);
    if (roleDiff !== 0) return roleDiff;
    return (a.fullName ?? "").localeCompare(b.fullName ?? "");
  });
  const names: string[] = [];
  const seen = new Set<string>();
  for (const row of sorted) {
    if (seen.has(row.userId)) continue;
    seen.add(row.userId);
    const name = (row.fullName ?? "").trim();
    if (name) names.push(name);
  }
  return names;
}

export function primaryUserIdFromAssignmentRows(
  rows: PreEtsAssignmentInstructorRow[]
): string | null {
  const primaries = rows.filter((row) => row.assignmentRole === "primary");
  if (primaries.length === 0) return null;
  primaries.sort((a, b) => (a.fullName ?? "").localeCompare(b.fullName ?? ""));
  return primaries[0]?.userId ?? null;
}

/** Batch-load Assignments-tab instructor names keyed by school id. */
export async function loadPreEtsAssignmentInstructorsBySchoolIds(
  admin: SupabaseClient,
  schoolIds: string[]
): Promise<Map<string, PreEtsSchoolAssignmentInstructors>> {
  const result = new Map<string, PreEtsSchoolAssignmentInstructors>();
  const uniqueIds = [...new Set(schoolIds.filter(Boolean))];
  for (const id of uniqueIds) {
    result.set(id, { primaryUserId: null, instructorNames: [] });
  }
  if (uniqueIds.length === 0) return result;

  const { data, error } = await admin
    .from("pre_ets_staff_school_assignments")
    .select("school_id, user_id, assignment_role, profiles(full_name)")
    .in("school_id", uniqueIds);

  if (error) throw new Error(error.message);

  const bySchool = new Map<string, PreEtsAssignmentInstructorRow[]>();
  for (const row of data ?? []) {
    const schoolId = row.school_id as string;
    const list = bySchool.get(schoolId) ?? [];
    list.push({
      schoolId,
      userId: row.user_id as string,
      assignmentRole: row.assignment_role as string,
      fullName: profileFullName(
        row.profiles as { full_name: string | null } | { full_name: string | null }[] | null
      ),
    });
    bySchool.set(schoolId, list);
  }

  for (const schoolId of uniqueIds) {
    const rows = bySchool.get(schoolId) ?? [];
    result.set(schoolId, {
      primaryUserId: primaryUserIdFromAssignmentRows(rows),
      instructorNames: instructorNamesFromAssignmentRows(rows),
    });
  }

  return result;
}

export type PreEtsRosterSchoolAssignment = {
  schoolId: string;
  schoolName: string;
  primaryUserId: string | null;
  instructorNames: string[];
};

/**
 * Schools that have an authorization (and thus any roster rows) for a service month,
 * including schools with no staff assignment yet.
 */
export async function loadPreEtsRosterSchoolsForServiceMonth(
  admin: SupabaseClient,
  serviceMonth: string
): Promise<PreEtsRosterSchoolAssignment[]> {
  const { data: auths, error: authError } = await admin
    .from("pre_ets_authorizations")
    .select("school_id, pre_ets_schools(name)")
    .eq("service_month", serviceMonth)
    .not("school_id", "is", null);

  if (authError) throw new Error(authError.message);

  const schoolNameById = new Map<string, string>();
  for (const row of auths ?? []) {
    const schoolId = row.school_id as string | null;
    if (!schoolId) continue;
    if (schoolNameById.has(schoolId)) continue;
    const school = row.pre_ets_schools as
      | { name: string }
      | { name: string }[]
      | null;
    const name = Array.isArray(school) ? school[0]?.name : school?.name;
    schoolNameById.set(schoolId, name?.trim() || "—");
  }

  const schoolIds = [...schoolNameById.keys()].sort((a, b) =>
    (schoolNameById.get(a) ?? "").localeCompare(schoolNameById.get(b) ?? "")
  );
  const instructorsBySchool = await loadPreEtsAssignmentInstructorsBySchoolIds(admin, schoolIds);

  return schoolIds.map((schoolId) => {
    const instructors = instructorsBySchool.get(schoolId) ?? {
      primaryUserId: null,
      instructorNames: [],
    };
    return {
      schoolId,
      schoolName: schoolNameById.get(schoolId) ?? "—",
      primaryUserId: instructors.primaryUserId,
      instructorNames: instructors.instructorNames,
    };
  });
}

/** Remove the primary assignment for a school (picker cleared). */
export async function clearPreEtsPrimaryInstructorForSchool(
  admin: SupabaseClient,
  schoolId: string
): Promise<void> {
  const { error } = await admin
    .from("pre_ets_staff_school_assignments")
    .delete()
    .eq("school_id", schoolId)
    .eq("assignment_role", "primary");
  if (error) throw new Error(error.message);
}

/** Primary instructor for a school from staff assignments, or null if none. */
export async function resolvePrimaryInstructorForSchool(
  admin: SupabaseClient,
  schoolId: string
): Promise<PreEtsSchoolInstructor | null> {
  const { data } = await admin
    .from("pre_ets_staff_school_assignments")
    .select("user_id, assignment_role, profiles(full_name)")
    .eq("school_id", schoolId);

  if (!data?.length) return null;

  const byRole = new Map(data.map((row) => [row.assignment_role as string, row]));
  for (const role of ASSIGNMENT_ROLE_PRIORITY) {
    const match = byRole.get(role);
    if (!match) continue;
    const fullName = profileFullName(
      match.profiles as { full_name: string | null } | { full_name: string | null }[] | null
    );
    return { userId: match.user_id as string, fullName };
  }

  return null;
}

/** Co-instructor for a school from staff assignments, or null if none. */
export async function resolveCoInstructorForSchool(
  admin: SupabaseClient,
  schoolId: string
): Promise<PreEtsSchoolInstructor | null> {
  const { data } = await admin
    .from("pre_ets_staff_school_assignments")
    .select("user_id, profiles(full_name)")
    .eq("school_id", schoolId)
    .eq("assignment_role", "co_instructor")
    .limit(1)
    .maybeSingle();

  if (!data) return null;
  const fullName = profileFullName(
    data.profiles as { full_name: string | null } | { full_name: string | null }[] | null
  );
  return { userId: data.user_id as string, fullName };
}
