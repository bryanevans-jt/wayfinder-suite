import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { respondWithLoggedError } from "@wayfinder/supabase/error-log";
import { loadBlockedPreEtsServiceMonths } from "@wayfinder/supabase/pre-ets-field-release";
import {
  loadPreEtsAssignedSchoolIds,
  loadPreEtsAssignmentInstructorsBySchoolIds,
} from "@wayfinder/supabase/pre-ets-staff-assignments";
import {
  filterAuthorizationsForFieldGate,
  isPreEtsAuthorizationVisibleToRole,
  preEtsReleasedAuthorizationGateApplies,
} from "@/lib/pre-ets-field-gate";
import { isPreEtsApiError, requirePreEtsApi } from "@/lib/pre-ets-api-auth";
import {
  buildPreEtsSearchIlikeOrFilter,
  buildPreEtsStudentSearchOrFilter,
  filterRosterAuthsByAssignedSchools,
  pickMostRecentPreEtsRosterAuth,
  PRE_ETS_STUDENT_SEARCH_LIMIT,
  type PreEtsStudentRosterAuthRef,
} from "@/lib/pre-ets-search-query";
import {
  isPreEtsServiceMonthFilterOmitted,
  parsePreEtsServiceMonthFilter,
} from "@/lib/pre-ets-service-month";
import { NextResponse } from "next/server";

function relationOne<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

export async function GET(request: Request) {
  const route = "api/pre-ets/search";
  const auth = await requirePreEtsApi("access");
  if (isPreEtsApiError(auth)) return auth;

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const type = url.searchParams.get("type") ?? "all";
  const month = url.searchParams.get("month");

  if (!q && isPreEtsServiceMonthFilterOmitted(month)) {
    return NextResponse.json({ results: [] });
  }

  let serviceMonthFilter: string | null = null;
  if (!isPreEtsServiceMonthFilterOmitted(month)) {
    const parsed = parsePreEtsServiceMonthFilter(month);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    serviceMonthFilter = parsed.serviceMonth;
  }

  try {
    const admin = createServiceRoleClient();
    const results: Record<string, unknown>[] = [];
    const assignedSchoolIds = await loadPreEtsAssignedSchoolIds(
      admin,
      auth.userId,
      auth.role
    );
    const blockedMonths = await loadBlockedPreEtsServiceMonths(admin);
    const gate = preEtsReleasedAuthorizationGateApplies(auth.role, auth.settings);

    if ((type === "all" || type === "student") && q) {
      if (assignedSchoolIds && assignedSchoolIds.length === 0) {
        // Instructor/TS with explicit empty assignment set — no schools in scope.
      } else {
        const { data: students } = await admin
          .from("pre_ets_students")
          .select("id, participant_id, full_name, school_year, primary_school_id")
          .or(buildPreEtsStudentSearchOrFilter(q))
          .limit(80);

        const matched = students ?? [];
        if (matched.length > 0) {
          const studentIds = matched.map((s) => s.id as string);
          const { data: entries } = await admin
            .from("pre_ets_roster_entries")
            .select(
              "student_id, authorization_id, pre_ets_authorizations(id, auth_number, auth_type, field_released_at, service_month, school_id, pre_ets_schools(name), pre_ets_program_groups(group_name))"
            )
            .in("student_id", studentIds)
            .is("removed_at", null);

          const rosterByStudent = new Map<string, PreEtsStudentRosterAuthRef[]>();
          const schoolIdsForInstructors = new Set<string>();
          for (const entry of entries ?? []) {
            const studentId = entry.student_id as string;
            const authRaw = relationOne(
              entry.pre_ets_authorizations as
                | Record<string, unknown>
                | Record<string, unknown>[]
                | null
            );
            if (!authRaw) continue;
            if (
              !isPreEtsAuthorizationVisibleToRole(
                {
                  auth_number: (authRaw.auth_number as string | null) ?? null,
                  auth_type: (authRaw.auth_type as string) ?? "group",
                  field_released_at:
                    (authRaw.field_released_at as string | null | undefined) ?? null,
                  service_month: (authRaw.service_month as string | null) ?? null,
                },
                auth.role,
                auth.settings,
                blockedMonths
              )
            ) {
              continue;
            }
            const school = relationOne(
              authRaw.pre_ets_schools as
                | { name: string }
                | { name: string }[]
                | null
            );
            const group = relationOne(
              authRaw.pre_ets_program_groups as
                | { group_name: string }
                | { group_name: string }[]
                | null
            );
            const schoolId = (authRaw.school_id as string | null) ?? null;
            if (schoolId) schoolIdsForInstructors.add(schoolId);
            const ref: PreEtsStudentRosterAuthRef = {
              authorizationId: authRaw.id as string,
              serviceMonth: (authRaw.service_month as string | null) ?? null,
              schoolId,
              schoolName: school?.name ?? null,
              groupName: group?.group_name ?? null,
              // Filled from Assignments-tab mapping after the batch load below.
              instructorNames: [],
              fieldReleasedAt:
                (authRaw.field_released_at as string | null | undefined) ?? null,
              authNumber: (authRaw.auth_number as string | null) ?? null,
              authType: (authRaw.auth_type as string | null) ?? null,
            };
            const list = rosterByStudent.get(studentId) ?? [];
            list.push(ref);
            rosterByStudent.set(studentId, list);
          }

          const instructorsBySchool = await loadPreEtsAssignmentInstructorsBySchoolIds(
            admin,
            [...schoolIdsForInstructors]
          );
          for (const refs of rosterByStudent.values()) {
            for (const ref of refs) {
              if (!ref.schoolId) continue;
              ref.instructorNames =
                instructorsBySchool.get(ref.schoolId)?.instructorNames ?? [];
            }
          }

          for (const student of matched) {
            const scoped = filterRosterAuthsByAssignedSchools(
              rosterByStudent.get(student.id as string) ?? [],
              assignedSchoolIds
            );
            if (scoped.length === 0) continue;
            const recent = pickMostRecentPreEtsRosterAuth(scoped);
            if (!recent) continue;

            const schools = Array.from(
              new Set(scoped.map((r) => r.schoolName).filter(Boolean) as string[])
            );
            const groups = Array.from(
              new Set(scoped.map((r) => r.groupName).filter(Boolean) as string[])
            );
            const instructors = Array.from(
              new Set(scoped.flatMap((r) => r.instructorNames).filter(Boolean))
            );

            results.push({
              kind: "student",
              id: student.id,
              participant_id: student.participant_id,
              full_name: student.full_name,
              school_year: student.school_year,
              school_name: recent.schoolName ?? schools[0] ?? null,
              group_name: recent.groupName ?? groups[0] ?? null,
              instructor_names: instructors.length
                ? instructors
                : recent.instructorNames,
              schools,
              groups,
              most_recent_authorization_id: recent.authorizationId,
              most_recent_service_month: recent.serviceMonth,
            });
            if (results.filter((r) => r.kind === "student").length >= PRE_ETS_STUDENT_SEARCH_LIMIT) {
              break;
            }
          }
        }
      }
    }

    if ((type === "all" || type === "school") && q) {
      let schoolQuery = admin
        .from("pre_ets_schools")
        .select("id, name, district_id, pre_ets_districts(gvra_district_number, school_year)")
        .ilike("name", `%${q}%`)
        .limit(25);
      if (assignedSchoolIds) {
        if (assignedSchoolIds.length === 0) {
          schoolQuery = schoolQuery.in("id", ["00000000-0000-0000-0000-000000000000"]);
        } else {
          schoolQuery = schoolQuery.in("id", assignedSchoolIds);
        }
      }
      const { data } = await schoolQuery;
      for (const row of data ?? []) {
        results.push({ kind: "school", ...row });
      }
    }

    if ((type === "all" || type === "authorization") && q) {
      let authQuery = admin
        .from("pre_ets_authorizations")
        .select(
          "id, auth_number, auth_type, field_released_at, service_code, service_month, school_id, pre_ets_schools(name)"
        )
        .ilike("auth_number", `%${q}%`)
        .limit(40);
      if (assignedSchoolIds) {
        if (assignedSchoolIds.length === 0) {
          authQuery = authQuery.in("school_id", ["00000000-0000-0000-0000-000000000000"]);
        } else {
          authQuery = authQuery.in("school_id", assignedSchoolIds);
        }
      }
      const { data } = await authQuery;
      const visible = filterAuthorizationsForFieldGate(
        (data ?? []).map((row) => ({
          ...row,
          auth_number: row.auth_number as string | null,
          auth_type: row.auth_type as string,
          field_released_at: row.field_released_at as string | null,
          service_month: row.service_month as string | null,
        })),
        gate,
        blockedMonths
      ).slice(0, 25);
      for (const row of visible) {
        results.push({ kind: "authorization", ...row });
      }
    }

    if (type === "month" && serviceMonthFilter) {
      let monthQuery = admin
        .from("pre_ets_authorizations")
        .select(
          "id, auth_number, auth_type, field_released_at, service_code, service_month, school_id, pre_ets_schools(name)"
        )
        .eq("service_month", serviceMonthFilter)
        .limit(100);
      if (assignedSchoolIds) {
        if (assignedSchoolIds.length === 0) {
          monthQuery = monthQuery.in("school_id", ["00000000-0000-0000-0000-000000000000"]);
        } else {
          monthQuery = monthQuery.in("school_id", assignedSchoolIds);
        }
      }
      const { data } = await monthQuery;
      const visible = filterAuthorizationsForFieldGate(
        (data ?? []).map((row) => ({
          ...row,
          auth_number: row.auth_number as string | null,
          auth_type: row.auth_type as string,
          field_released_at: row.field_released_at as string | null,
          service_month: row.service_month as string | null,
        })),
        gate,
        blockedMonths
      );
      for (const row of visible) {
        results.push({ kind: "month_auth", ...row });
      }
    }

    return NextResponse.json({ results });
  } catch (err) {
    return respondWithLoggedError("staff", route, err, {
      userId: auth.userId,
      userRole: auth.role,
    });
  }
}
