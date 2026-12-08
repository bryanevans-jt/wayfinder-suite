import Link from "next/link";
import { redirect } from "next/navigation";
import { requireRendezvousAccess } from "@/lib/session";
import { TeamCalendar } from "@/components/TeamCalendar";
import { TeamBookingLinks } from "@/components/TeamBookingLinks";
import { AppShell } from "@/components/AppShell";
import { SignOutButton } from "@wayfinder/auth-ui";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  canViewTeamBookingLinks,
  rendezvousScheduleNavLabel,
} from "@/lib/schedule-permissions";
import { loadTeamBookingLinks } from "@/lib/team-booking-links";

export default async function CalendarPage() {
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

  const scheduleNavLabel = rendezvousScheduleNavLabel(gate.session.role);
  const showTeamLinks = canViewTeamBookingLinks(gate.session.role);
  const teamLinks = showTeamLinks
    ? await loadTeamBookingLinks(createAdminClient(), {
        userId: gate.session.userId,
        role: gate.session.role,
      })
    : null;

  return (
    <AppShell
      showStaffNav
      showAdminSetup
      scheduleNavLabel={scheduleNavLabel}
      signOutSlot={<SignOutButton />}
    >
      <main className="rv-shell max-w-6xl">
        <Link href="/" className="rv-nav-link">
          ← Home
        </Link>
        <p className="rv-kicker rv-rise mt-8">Schedule</p>
        <h1 className="rv-display rv-rise rv-rise-delay-1 mt-2 text-4xl sm:text-5xl md:text-6xl">
          Team Calendar
        </h1>
        <p className="rv-rise rv-rise-delay-2 mt-3 max-w-2xl text-lg text-brand-black/70">
          Day, week, and month grid with each person&apos;s Google Calendar overlaid.
          Use the checkboxes to show or hide people. Tap an event for details.
        </p>
        <div className="rv-rise rv-rise-delay-3 mt-10">
          <TeamCalendar />
        </div>
        {teamLinks ? (
          <TeamBookingLinks links={teamLinks.links} scopeLabel={teamLinks.scopeLabel} />
        ) : null}
      </main>
    </AppShell>
  );
}
