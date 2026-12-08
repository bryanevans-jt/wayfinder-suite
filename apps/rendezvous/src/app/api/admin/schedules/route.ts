import { isSuperAdminRole } from "@wayfinder/supabase/roles";
import { requireRendezvousAccess } from "@/lib/session";
import { createAdminClient, createUserDb } from "@/lib/supabase/admin";
import { isValidSlug } from "@/lib/scheduling/slug";
import {
  DEFAULT_BOOKING_WINDOW_DAYS,
  DEFAULT_BUFFER_MINUTES,
  DEFAULT_MEETING_LENGTH_MINUTES,
  DEFAULT_MIN_NOTICE_HOURS,
  DEFAULT_WEEKLY_HOURS,
  displayNameForMember,
  isRendezvousTeamMemberRole,
  slugFromPersonName,
} from "@/lib/scheduling/schedule-defaults";
import { softRemoveStaffSchedule } from "@/lib/scheduling/open-schedules";
import {
  canEditRendezvousStaffSchedule,
  canRemoveRendezvousSchedule,
} from "@/lib/schedule-permissions";
import { NextResponse } from "next/server";

export async function GET() {
  const gate = await requireRendezvousAccess();
  if (!gate.ok) {
    return NextResponse.json({ error: "Not found" }, { status: gate.status });
  }

  const { db } = await createUserDb();
  let query = db.from("staff_schedules").select("*").order("slug");
  if (!isSuperAdminRole(gate.session.role)) {
    query = query.eq("staff_user_id", gate.session.userId);
  }

  const { data: schedules, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const active = (schedules ?? []).filter((s) => {
    const removed = (s as { removed_at?: string | null }).removed_at;
    return removed == null;
  });

  const ids = active.map((s) => s.id as string);
  const { data: hours } = ids.length
    ? await db.from("weekly_hours").select("*").in("schedule_id", ids)
    : { data: [] };

  return NextResponse.json({
    schedules: active,
    weeklyHours: hours ?? [],
  });
}

export async function POST(request: Request) {
  const gate = await requireRendezvousAccess();
  if (!gate.ok) {
    return NextResponse.json({ error: "Not found" }, { status: gate.status });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const staffUserId = typeof body.staffUserId === "string" ? body.staffUserId : "";
  if (!staffUserId) {
    return NextResponse.json({ error: "staffUserId is required" }, { status: 400 });
  }

  if (
    !canEditRendezvousStaffSchedule({
      actorRole: gate.session.role,
      actorUserId: gate.session.userId,
      targetStaffUserId: staffUserId,
    })
  ) {
    return NextResponse.json(
      { error: "Forbidden — you can only edit your own schedule" },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const { db } = await createUserDb();
  const { data: profile } = await admin
    .from("profiles")
    .select("id, full_name, first_name, last_name, role")
    .eq("id", staffUserId)
    .maybeSingle();
  if (!profile) {
    return NextResponse.json({ error: "Team member profile not found" }, { status: 404 });
  }
  if (!isRendezvousTeamMemberRole(profile.role as string | null)) {
    return NextResponse.json(
      { error: "Schedules are only for Wayfinder team members" },
      { status: 400 }
    );
  }

  const member = {
    id: profile.id as string,
    full_name: (profile.full_name as string | null) ?? null,
    first_name: (profile.first_name as string | null) ?? null,
    last_name: (profile.last_name as string | null) ?? null,
    role: (profile.role as string | null) ?? null,
  };

  const slug =
    typeof body.slug === "string" && body.slug.trim()
      ? body.slug.trim().toLowerCase()
      : slugFromPersonName({
          firstName: member.first_name,
          lastName: member.last_name,
          fullName: member.full_name,
        });
  if (!isValidSlug(slug)) {
    return NextResponse.json({ error: "Invalid slug" }, { status: 400 });
  }

  const weeklyHours = Array.isArray(body.weeklyHours)
    ? body.weeklyHours
    : DEFAULT_WEEKLY_HOURS;

  const row: Record<string, unknown> = {
    staff_user_id: staffUserId,
    slug,
    display_name:
      typeof body.displayName === "string" && body.displayName.trim()
        ? body.displayName.trim()
        : displayNameForMember(member),
    enabled: body.enabled === true,
    meeting_length_minutes:
      typeof body.meetingLengthMinutes === "number"
        ? body.meetingLengthMinutes
        : DEFAULT_MEETING_LENGTH_MINUTES,
    buffer_minutes:
      typeof body.bufferMinutes === "number" ? body.bufferMinutes : DEFAULT_BUFFER_MINUTES,
    min_notice_hours:
      typeof body.minNoticeHours === "number"
        ? body.minNoticeHours
        : DEFAULT_MIN_NOTICE_HOURS,
    booking_window_days:
      typeof body.bookingWindowDays === "number"
        ? body.bookingWindowDays
        : DEFAULT_BOOKING_WINDOW_DAYS,
    default_location:
      typeof body.defaultLocation === "string" ? body.defaultLocation.trim() : null,
    timezone:
      typeof body.timezone === "string" && body.timezone.trim()
        ? body.timezone.trim()
        : "America/New_York",
  };

  // Super Admin re-adding a soft-removed member clears the archive flag when present.
  if (isSuperAdminRole(gate.session.role)) {
    row.removed_at = null;
  }

  const { data: schedule, error } = await db
    .from("staff_schedules")
    .upsert(row, { onConflict: "staff_user_id" })
    .select("*")
    .single();
  if (error) {
    // Soft-degrade when removed_at column is not migrated yet.
    if (/removed_at/i.test(error.message) && "removed_at" in row) {
      delete row.removed_at;
      const retry = await db
        .from("staff_schedules")
        .upsert(row, { onConflict: "staff_user_id" })
        .select("*")
        .single();
      if (retry.error) {
        return NextResponse.json({ error: retry.error.message }, { status: 500 });
      }
      try {
        await replaceWeeklyHours(db, retry.data.id as string, weeklyHours);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Weekly hours save failed";
        return NextResponse.json({ error: message }, { status: 500 });
      }
      return NextResponse.json({ ok: true, schedule: retry.data });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  try {
    await replaceWeeklyHours(db, schedule.id as string, weeklyHours);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Weekly hours save failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, schedule });
}

export async function PATCH(request: Request) {
  const gate = await requireRendezvousAccess();
  if (!gate.ok) {
    return NextResponse.json({ error: "Not found" }, { status: gate.status });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const { db } = await createUserDb();
  const { data: existing, error: existingErr } = await db
    .from("staff_schedules")
    .select("id, staff_user_id, removed_at")
    .eq("id", id)
    .maybeSingle();
  if (existingErr) {
    return NextResponse.json({ error: existingErr.message }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }

  const targetStaffUserId = existing.staff_user_id as string;
  if (
    !canEditRendezvousStaffSchedule({
      actorRole: gate.session.role,
      actorUserId: gate.session.userId,
      targetStaffUserId,
    })
  ) {
    return NextResponse.json(
      { error: "Forbidden — you can only edit your own schedule" },
      { status: 403 }
    );
  }

  const patch: Record<string, unknown> = {};
  if (typeof body?.enabled === "boolean") patch.enabled = body.enabled;
  if (typeof body?.displayName === "string") patch.display_name = body.displayName.trim();
  if (typeof body?.slug === "string") {
    const slug = body.slug.trim().toLowerCase();
    if (!isValidSlug(slug)) {
      return NextResponse.json({ error: "Invalid slug" }, { status: 400 });
    }
    patch.slug = slug;
  }
  if (typeof body?.meetingLengthMinutes === "number") {
    patch.meeting_length_minutes = body.meetingLengthMinutes;
  }
  if (typeof body?.bufferMinutes === "number") patch.buffer_minutes = body.bufferMinutes;
  if (typeof body?.minNoticeHours === "number") patch.min_notice_hours = body.minNoticeHours;
  if (typeof body?.bookingWindowDays === "number") {
    patch.booking_window_days = body.bookingWindowDays;
  }
  if (typeof body?.defaultLocation === "string") {
    patch.default_location = body.defaultLocation.trim();
  }
  if (typeof body?.timezone === "string") patch.timezone = body.timezone.trim();

  const { data, error } = await db
    .from("staff_schedules")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  if (Array.isArray(body?.weeklyHours)) {
    try {
      await replaceWeeklyHours(db, id, body.weeklyHours);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Weekly hours save failed";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true, schedule: data });
}

/**
 * Super Admin soft-remove: archive via removed_at when migrated, else close
 * the booking page (enabled=false) so past bookings stay intact.
 */
export async function DELETE(request: Request) {
  const gate = await requireRendezvousAccess();
  if (!gate.ok) {
    return NextResponse.json({ error: "Not found" }, { status: gate.status });
  }

  if (!canRemoveRendezvousSchedule(gate.session.role)) {
    return NextResponse.json(
      { error: "Forbidden — only Super Admin can remove schedules" },
      { status: 403 }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const admin = createAdminClient();
  const { data: existing, error: existingErr } = await admin
    .schema("rendezvous")
    .from("staff_schedules")
    .select("id, staff_user_id")
    .eq("id", id)
    .maybeSingle();
  if (existingErr) {
    return NextResponse.json({ error: existingErr.message }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }

  try {
    const result = await softRemoveStaffSchedule(admin, id);
    return NextResponse.json({
      ok: true,
      mode: result.mode,
      scheduleId: id,
      staffUserId: existing.staff_user_id,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Remove failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function replaceWeeklyHours(
  db: Awaited<ReturnType<typeof createUserDb>>["db"],
  scheduleId: string,
  weeklyHours: unknown[]
) {
  await db.from("weekly_hours").delete().eq("schedule_id", scheduleId);
  const inserts = weeklyHours
    .map((wh) => {
      const rec = wh as Record<string, unknown>;
      return {
        schedule_id: scheduleId,
        day_of_week: Number(rec.dayOfWeek),
        start_time: String(rec.startTime),
        end_time: String(rec.endTime),
      };
    })
    .filter(
      (wh) =>
        Number.isFinite(wh.day_of_week) &&
        wh.day_of_week >= 0 &&
        wh.day_of_week <= 6 &&
        wh.start_time &&
        wh.end_time
    );
  if (inserts.length) {
    const { error: hoursErr } = await db.from("weekly_hours").insert(inserts);
    if (hoursErr) {
      throw new Error(hoursErr.message);
    }
  }
}
