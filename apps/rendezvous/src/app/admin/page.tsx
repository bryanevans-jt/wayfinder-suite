import Link from "next/link";
import { redirect } from "next/navigation";
import { isSuperAdminRole } from "@wayfinder/supabase/roles";
import { requireRendezvousAccess } from "@/lib/session";
import { createAdminClient, rendezvousSchema } from "@/lib/supabase/admin";
import { AdminScheduleForm } from "@/components/AdminScheduleForm";
import { buildPublicBookingUrl } from "@/lib/env";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { AppShell } from "@/components/AppShell";
import { RendezvousLogo } from "@/components/RendezvousLogo";
import { RemoveScheduleButton } from "@/components/RemoveScheduleButton";
import { TeamBookingLinks } from "@/components/TeamBookingLinks";
import { SignOutButton } from "@wayfinder/auth-ui";
import {
  displayNameForMember,
  ensureTeamMemberSchedules,
  listEligibleTeamMembers,
} from "@/lib/scheduling/team-schedules";
import { listActiveStaffSchedules } from "@/lib/scheduling/open-schedules";
import {
  canRemoveRendezvousSchedule,
  canViewTeamBookingLinks,
  rendezvousScheduleNavLabel,
} from "@/lib/schedule-permissions";
import { loadTeamBookingLinks } from "@/lib/team-booking-links";

export default async function AdminPage() {
  const gate = await requireRendezvousAccess();
  if (!gate.ok) {
    if (gate.status === 401) redirect("/login");
    return (
      <AppShell>
        <main className="rv-shell text-center">
          <h1 className="rv-display text-3xl">Not Found</h1>
        </main>
      </AppShell>
    );
  }

  const isSuperAdmin = isSuperAdminRole(gate.session.role);
  const showRemove = canRemoveRendezvousSchedule(gate.session.role);
  const showTeamLinks = canViewTeamBookingLinks(gate.session.role);
  const admin = createAdminClient();

  if (isSuperAdmin) {
    await ensureTeamMemberSchedules(admin);
  }

  const members = isSuperAdmin ? await listEligibleTeamMembers(admin) : [];
  const staffOptions = members.map((p) => ({
    id: p.id,
    label: `${displayNameForMember(p)} (${p.role})`,
    firstName: p.first_name,
    lastName: p.last_name,
    fullName: p.full_name,
  }));

  const db = rendezvousSchema(admin);
  const activeSchedules = isSuperAdmin
    ? await listActiveStaffSchedules(admin)
    : await listActiveStaffSchedules(admin, {
        staffUserIds: [gate.session.userId],
      });

  const scheduleIds = activeSchedules.map((s) => s.id);
  const { data: hours } = scheduleIds.length
    ? await db.from("weekly_hours").select("*").in("schedule_id", scheduleIds)
    : { data: [] };

  const scheduledUserIds = new Set(activeSchedules.map((s) => s.staff_user_id));
  const addOptions = isSuperAdmin
    ? staffOptions.filter((s) => !scheduledUserIds.has(s.id))
    : [];

  const ownSchedule = activeSchedules.find(
    (s) => s.staff_user_id === gate.session.userId
  );
  const ownMemberOption = {
    id: gate.session.userId,
    label: gate.session.fullName || "Me",
    firstName: null as string | null,
    lastName: null as string | null,
    fullName: gate.session.fullName,
  };

  const teamLinks = showTeamLinks
    ? await loadTeamBookingLinks(admin, {
        userId: gate.session.userId,
        role: gate.session.role,
      })
    : null;

  const pageTitle = rendezvousScheduleNavLabel(gate.session.role);
  const pageBlurb = isSuperAdmin
    ? "Manage every team booking page. Super Admin can edit any schedule and remove members from Rendezvous. Past bookings stay preserved on remove."
    : "Edit your hours, Open/Closed status, and booking link. You can only change your own schedule. Team booking links also appear on Team Calendar when you can view them.";

  return (
    <AppShell
      showStaffNav
      showAdminSetup
      scheduleNavLabel={pageTitle}
      signOutSlot={<SignOutButton />}
    >
      <main className="rv-shell">
        <Link href="/" className="rv-nav-link">
          ← Home
        </Link>
        <div className="rv-rise mt-8">
          <RendezvousLogo priority />
        </div>
        <p className="rv-kicker rv-rise rv-rise-delay-1 mt-6">Configuration</p>
        <h1 className="rv-display rv-rise rv-rise-delay-2 mt-2 text-4xl sm:text-5xl md:text-6xl">
          {pageTitle}
        </h1>
        <p className="rv-rise rv-rise-delay-3 mt-3 max-w-2xl text-lg text-brand-black/70">
          {pageBlurb}
        </p>

        {isSuperAdmin ? (
          <section className="rv-rise rv-rise-delay-3 mt-12">
            <h2 className="rv-display text-2xl sm:text-3xl">Existing Schedules</h2>
            {activeSchedules.length === 0 ? (
              <p className="mt-4 text-sm text-brand-black/60">None yet.</p>
            ) : (
              <div className="mt-6 space-y-8">
                {activeSchedules.map((s) => {
                  const url = buildPublicBookingUrl(s.slug);
                  const weeklyHours = (hours ?? [])
                    .filter((h) => h.schedule_id === s.id)
                    .map((h) => ({
                      dayOfWeek: Number(h.day_of_week),
                      startTime: String(h.start_time).slice(0, 5),
                      endTime: String(h.end_time).slice(0, 5),
                    }));
                  const member = staffOptions.find((o) => o.id === s.staff_user_id);
                  const label = s.display_name || s.slug;
                  return (
                    <div key={s.id} className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--rv-line)] pb-4">
                        <div>
                          <p className="text-xl font-semibold text-brand-green">{label}</p>
                          <p className="text-sm text-brand-black/60">
                            {s.enabled ? "Open" : "Closed"} · /book/{s.slug}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <CopyLinkButton url={url} />
                          {showRemove ? (
                            <RemoveScheduleButton
                              scheduleId={s.id}
                              displayName={label}
                            />
                          ) : null}
                        </div>
                      </div>
                      <AdminScheduleForm
                        staffOptions={member ? [member] : staffOptions}
                        initial={{
                          id: s.id,
                          staffUserId: s.staff_user_id,
                          slug: s.slug,
                          displayName: s.display_name || "",
                          enabled: Boolean(s.enabled),
                          meetingLengthMinutes: s.meeting_length_minutes ?? 60,
                          bufferMinutes: s.buffer_minutes ?? 0,
                          minNoticeHours: s.min_notice_hours ?? 24,
                          bookingWindowDays: s.booking_window_days ?? 14,
                          defaultLocation: s.default_location || "",
                          weeklyHours,
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <section className="rv-rise rv-rise-delay-3 mt-12">
            <h2 className="rv-display text-2xl sm:text-3xl">Your Schedule</h2>
            <div className="mt-6">
              {ownSchedule ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--rv-line)] pb-4">
                    <div>
                      <p className="text-xl font-semibold text-brand-green">
                        {ownSchedule.display_name || ownSchedule.slug}
                      </p>
                      <p className="text-sm text-brand-black/60">
                        {ownSchedule.enabled ? "Open" : "Closed"} · /book/{ownSchedule.slug}
                      </p>
                    </div>
                    <CopyLinkButton url={buildPublicBookingUrl(ownSchedule.slug)} />
                  </div>
                  <AdminScheduleForm
                    staffOptions={[ownMemberOption]}
                    initial={{
                      id: ownSchedule.id,
                      staffUserId: ownSchedule.staff_user_id,
                      slug: ownSchedule.slug,
                      displayName: ownSchedule.display_name || "",
                      enabled: Boolean(ownSchedule.enabled),
                      meetingLengthMinutes: ownSchedule.meeting_length_minutes ?? 60,
                      bufferMinutes: ownSchedule.buffer_minutes ?? 0,
                      minNoticeHours: ownSchedule.min_notice_hours ?? 24,
                      bookingWindowDays: ownSchedule.booking_window_days ?? 14,
                      defaultLocation: ownSchedule.default_location || "",
                      weeklyHours: (hours ?? [])
                        .filter((h) => h.schedule_id === ownSchedule.id)
                        .map((h) => ({
                          dayOfWeek: Number(h.day_of_week),
                          startTime: String(h.start_time).slice(0, 5),
                          endTime: String(h.end_time).slice(0, 5),
                        })),
                    }}
                  />
                </div>
              ) : (
                <AdminScheduleForm
                  staffOptions={[ownMemberOption]}
                  initial={{
                    staffUserId: gate.session.userId,
                    displayName: gate.session.fullName || "",
                  }}
                />
              )}
            </div>
          </section>
        )}

        {isSuperAdmin && addOptions.length > 0 ? (
          <section className="mt-16 border-t border-[color:var(--rv-line)] pt-12">
            <h2 className="rv-display text-2xl sm:text-3xl">Add A New Schedule</h2>
            <div className="mt-6">
              <AdminScheduleForm staffOptions={addOptions} />
            </div>
          </section>
        ) : null}

        {teamLinks ? (
          <TeamBookingLinks links={teamLinks.links} scopeLabel={teamLinks.scopeLabel} />
        ) : null}
      </main>
    </AppShell>
  );
}
