import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { respondWithLoggedError } from "@wayfinder/supabase/error-log";
import {
  clearPreEtsPrimaryInstructorForSchool,
  isPreEtsAssignmentPickerRole,
  loadPreEtsRosterSchoolsForServiceMonth,
  propagatePreEtsAssignmentInstructorToProgramGroups,
} from "@wayfinder/supabase/pre-ets-staff-assignments";
import { replacePreEtsPrimaryInstructorForSchool } from "@wayfinder/supabase/pre-ets-instructor-match";
import { isPreEtsApiError, requirePreEtsApi } from "@/lib/pre-ets-api-auth";
import {
  isPreEtsServiceMonthFilterOmitted,
  parsePreEtsServiceMonthFilter,
} from "@/lib/pre-ets-service-month";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const route = "api/pre-ets/staff-assignments";
  const auth = await requirePreEtsApi("setup");
  if (isPreEtsApiError(auth)) return auth;

  const url = new URL(request.url);
  const schoolId = url.searchParams.get("schoolId");
  const month = url.searchParams.get("month");

  try {
    const admin = createServiceRoleClient();

    if (!isPreEtsServiceMonthFilterOmitted(month)) {
      const parsed = parsePreEtsServiceMonthFilter(month);
      if (!parsed.ok) {
        return NextResponse.json({ error: parsed.error }, { status: 400 });
      }
      const schools = await loadPreEtsRosterSchoolsForServiceMonth(
        admin,
        parsed.serviceMonth
      );
      return NextResponse.json({
        serviceMonth: parsed.serviceMonth,
        inputMonth: parsed.inputMonth,
        schools,
      });
    }

    let query = admin
      .from("pre_ets_staff_school_assignments")
      .select(
        "id, school_id, user_id, assignment_role, created_at, pre_ets_schools(name), profiles(full_name, role)"
      )
      .order("created_at", { ascending: false })
      .limit(200);

    if (schoolId) query = query.eq("school_id", schoolId);

    const { data, error } = await query;
    if (error) {
      return respondWithLoggedError("staff", route, error, {
        userId: auth.userId,
        userRole: auth.role,
      });
    }

    return NextResponse.json({ assignments: data ?? [] });
  } catch (err) {
    return respondWithLoggedError("staff", route, err, {
      userId: auth.userId,
      userRole: auth.role,
    });
  }
}

export async function POST(request: Request) {
  const route = "api/pre-ets/staff-assignments";
  const auth = await requirePreEtsApi("setup");
  if (isPreEtsApiError(auth)) return auth;

  try {
    const body = (await request.json()) as {
      schoolId: string;
      userId?: string | null;
      assignmentRole?: "primary" | "co_instructor" | "supervisor";
      /** When true, set or clear the school's single primary instructor. */
      setPrimary?: boolean;
    };

    if (!body.schoolId) {
      return NextResponse.json({ error: "schoolId required" }, { status: 400 });
    }

    const admin = createServiceRoleClient();

    if (body.setPrimary) {
      const userId = typeof body.userId === "string" ? body.userId.trim() : "";
      if (!userId) {
        await clearPreEtsPrimaryInstructorForSchool(admin, body.schoolId);
        await propagatePreEtsAssignmentInstructorToProgramGroups(admin, {
          schoolId: body.schoolId,
          instructorName: null,
        });
        return NextResponse.json({ ok: true, cleared: true });
      }

      const { data: profile, error: profileError } = await admin
        .from("profiles")
        .select("id, full_name, role, is_active")
        .eq("id", userId)
        .maybeSingle();

      if (profileError) {
        return respondWithLoggedError("staff", route, profileError, {
          userId: auth.userId,
          userRole: auth.role,
        });
      }
      if (!profile?.is_active || !isPreEtsAssignmentPickerRole(profile.role as string)) {
        return NextResponse.json(
          {
            error:
              "Primary instructor must be an active Transition Specialist, Instructor, or Supervisor.",
          },
          { status: 400 }
        );
      }

      await replacePreEtsPrimaryInstructorForSchool(admin, {
        schoolId: body.schoolId,
        userId,
      });
      const displayName = (profile.full_name as string | null)?.trim() || null;
      await propagatePreEtsAssignmentInstructorToProgramGroups(admin, {
        schoolId: body.schoolId,
        instructorName: displayName,
      });
      return NextResponse.json({ ok: true, schoolId: body.schoolId, userId });
    }

    if (!body.userId) {
      return NextResponse.json({ error: "schoolId and userId required" }, { status: 400 });
    }

    const { data, error } = await admin
      .from("pre_ets_staff_school_assignments")
      .upsert(
        {
          school_id: body.schoolId,
          user_id: body.userId,
          assignment_role: body.assignmentRole ?? "primary",
        },
        { onConflict: "school_id,user_id,assignment_role" }
      )
      .select("id")
      .single();

    if (error) {
      return respondWithLoggedError("staff", route, error, {
        userId: auth.userId,
        userRole: auth.role,
      });
    }

    return NextResponse.json({ assignmentId: data.id });
  } catch (err) {
    return respondWithLoggedError("staff", route, err, {
      userId: auth.userId,
      userRole: auth.role,
    });
  }
}

export async function DELETE(request: Request) {
  const route = "api/pre-ets/staff-assignments";
  const auth = await requirePreEtsApi("setup");
  if (isPreEtsApiError(auth)) return auth;

  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  try {
    const admin = createServiceRoleClient();
    const { error } = await admin.from("pre_ets_staff_school_assignments").delete().eq("id", id);
    if (error) {
      return respondWithLoggedError("staff", route, error, {
        userId: auth.userId,
        userRole: auth.role,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return respondWithLoggedError("staff", route, err, {
      userId: auth.userId,
      userRole: auth.role,
    });
  }
}
