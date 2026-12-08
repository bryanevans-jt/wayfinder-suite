import type { SupabaseClient } from "@supabase/supabase-js";
import { roleDisplayName } from "@wayfinder/supabase/roles";
import { buildPublicBookingUrl } from "@/lib/env";
import { canViewAllRendezvousCalendars } from "@/lib/schedule-permissions";
import { listTeamCalendarVisibleStaffUserIds } from "@/lib/team-calendar-visibility";
import { listActiveStaffSchedules } from "@/lib/scheduling/open-schedules";
import type { TeamBookingLinkRow } from "@/components/TeamBookingLinks";

export async function loadTeamBookingLinks(
  admin: SupabaseClient,
  viewer: { userId: string; role: string | null }
): Promise<{ links: TeamBookingLinkRow[]; scopeLabel: string }> {
  const visibility = await listTeamCalendarVisibleStaffUserIds(admin, viewer);
  const scopedIds = visibility.staffUserIds.filter((id) => id !== viewer.userId);
  if (scopedIds.length === 0) {
    const scopeLabel = canViewAllRendezvousCalendars(viewer.role)
      ? "everyone with an open schedule"
      : "your team";
    return { links: [], scopeLabel };
  }

  const openSchedules = await listActiveStaffSchedules(admin, {
    enabledOnly: true,
    staffUserIds: scopedIds,
  });

  const staffIds = openSchedules.map((s) => s.staff_user_id);
  const { data: profiles } = staffIds.length
    ? await admin.from("profiles").select("id, full_name, role").in("id", staffIds)
    : { data: [] };

  const profileById = new Map(
    (profiles ?? []).map((p) => [
      p.id as string,
      {
        name: ((p.full_name as string) || "").trim() || "Team Member",
        role: (p.role as string | null) ?? null,
      },
    ])
  );

  const links: TeamBookingLinkRow[] = openSchedules
    .map((s) => {
      const profile = profileById.get(s.staff_user_id);
      const name =
        (s.display_name ?? "").trim() || profile?.name || "Team Member";
      return {
        staffUserId: s.staff_user_id,
        name,
        roleLabel: roleDisplayName(profile?.role ?? null),
        bookingUrl: buildPublicBookingUrl(s.slug),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const scopeLabel = canViewAllRendezvousCalendars(viewer.role)
    ? "everyone with an open schedule"
    : "your team";

  return { links, scopeLabel };
}
