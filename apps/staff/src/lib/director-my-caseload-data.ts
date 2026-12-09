import { clientDisplayName } from "@wayfinder/branding";
import type { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { isArchivedClient } from "@wayfinder/supabase/client-archive";
import type { DirectorCaseloadClient } from "@/components/director-my-caseload";

type Admin = ReturnType<typeof createServiceRoleClient>;

/** Clients assigned to a vocational director via es_client_assignments. */
export async function loadDirectorAssignedCaseload(
  admin: Admin,
  directorUserId: string
): Promise<DirectorCaseloadClient[]> {
  const { data: links } = await admin
    .from("es_client_assignments")
    .select("client_id")
    .eq("es_user_id", directorUserId);

  const clientIds = [...new Set((links ?? []).map((l) => l.client_id as string).filter(Boolean))];
  if (clientIds.length === 0) return [];

  const { data: clients } = await admin
    .from("clients")
    .select("id, full_name, contact_email, user_id, profile_id, archived_at, is_demo")
    .in("id", clientIds);

  const authIds = [
    ...new Set(
      (clients ?? [])
        .map((c) => (c.user_id as string | null) ?? (c.profile_id as string | null))
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const nameByAuthId = new Map<string, string | null>();
  if (authIds.length > 0) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, full_name")
      .in("id", authIds);
    for (const p of profiles ?? []) {
      nameByAuthId.set(p.id as string, (p.full_name as string | null) ?? null);
    }
  }

  return (clients ?? [])
    .filter((c) => c.is_demo !== true)
    .map((c) => {
      const authId = (c.user_id as string | null) ?? (c.profile_id as string | null);
      const name = clientDisplayName({
        full_name: (authId ? nameByAuthId.get(authId) : null) ?? (c.full_name as string | null),
        contact_email: c.contact_email as string | null,
      });
      return {
        id: c.id as string,
        name,
        archived: isArchivedClient(c.archived_at as string | null),
      };
    });
}
