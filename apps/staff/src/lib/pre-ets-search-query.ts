/**
 * Build a safe PostgREST `.or()` clause for ilike matches across columns.
 * Values are double-quoted so commas / operators in `q` cannot reshape the filter.
 */
export function buildPreEtsSearchIlikeOrFilter(columns: string[], q: string): string {
  const escaped = q.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const pattern = `"%${escaped}%"`;
  return columns.map((column) => `${column}.ilike.${pattern}`).join(",");
}

function quotePostgrestValue(raw: string): string {
  const escaped = raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Student search: case-insensitive partial name match, exact or prefix PID match
 * (PID is not a mid-string contains match).
 */
export function buildPreEtsStudentSearchOrFilter(q: string): string {
  const trimmed = q.trim();
  const namePattern = quotePostgrestValue(`%${trimmed}%`);
  const exactPid = quotePostgrestValue(trimmed);
  const prefixPid = quotePostgrestValue(`${trimmed}%`);
  return [
    `full_name.ilike.${namePattern}`,
    `participant_id.eq.${exactPid}`,
    `participant_id.ilike.${prefixPid}`,
  ].join(",");
}

/** Pure match helper for unit tests (mirrors buildPreEtsStudentSearchOrFilter intent). */
export function studentMatchesPreEtsSearchQuery(opts: {
  fullName: string | null | undefined;
  participantId: string | null | undefined;
  query: string;
}): boolean {
  const q = opts.query.trim().toLowerCase();
  if (!q) return false;
  const name = (opts.fullName ?? "").toLowerCase();
  const pid = (opts.participantId ?? "").toLowerCase();
  if (name.includes(q)) return true;
  if (pid === q) return true;
  if (pid.startsWith(q)) return true;
  return false;
}

export type PreEtsStudentRosterAuthRef = {
  authorizationId: string;
  serviceMonth: string | null;
  schoolId: string | null;
  schoolName: string | null;
  groupName: string | null;
  instructorNames: string[];
  fieldReleasedAt?: string | null;
  authNumber?: string | null;
  authType?: string | null;
};

/**
 * Most recent roster = highest service_month (YYYY-MM-DD / YYYY-MM), then
 * authorization id as a stable tie-breaker.
 */
export function pickMostRecentPreEtsRosterAuth(
  rows: PreEtsStudentRosterAuthRef[]
): PreEtsStudentRosterAuthRef | null {
  if (rows.length === 0) return null;
  return [...rows].sort((a, b) => {
    const am = (a.serviceMonth ?? "").slice(0, 10);
    const bm = (b.serviceMonth ?? "").slice(0, 10);
    if (am !== bm) return bm.localeCompare(am);
    return b.authorizationId.localeCompare(a.authorizationId);
  })[0]!;
}

/** Keep roster rows whose school is in the assignment allow-list (null = unrestricted). */
export function filterRosterAuthsByAssignedSchools(
  rows: PreEtsStudentRosterAuthRef[],
  assignedSchoolIds: string[] | null
): PreEtsStudentRosterAuthRef[] {
  if (!assignedSchoolIds) return rows;
  if (assignedSchoolIds.length === 0) return [];
  const allowed = new Set(assignedSchoolIds);
  return rows.filter((row) => row.schoolId && allowed.has(row.schoolId));
}

export const PRE_ETS_STUDENT_SEARCH_LIMIT = 25;
