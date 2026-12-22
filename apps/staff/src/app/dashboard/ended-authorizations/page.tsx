import { EndedAuthorizationsWorkspace } from "@/components/ended-authorizations-workspace";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  canActivateEndedAuthorization,
  canHideEndedAuthorization,
  canManageEndedAuthorizationMeta,
  canViewEndedAuthorizationsPage,
} from "@wayfinder/supabase/ended-authorizations";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import { staffHomePath } from "@wayfinder/supabase/roles";
import { redirect } from "next/navigation";

export default async function EndedAuthorizationsPage() {
  const session = await getAppSession();
  if (!session || !canViewEndedAuthorizationsPage(session.effectiveRole)) {
    redirect(staffHomePath(session?.effectiveRole ?? null));
  }

  const admin = createServiceRoleClient();
  const { data: services } = await admin
    .from("services")
    .select("id, name")
    .order("name", { ascending: true });

  const serviceOptions = (services ?? [])
    .map((s) => ({
      id: s.id as string,
      name: ((s.name as string | null)?.trim() || "Service") as string,
    }))
    .filter((s) => s.id);

  const canActivate =
    canActivateEndedAuthorization(session.effectiveRole) && !session.isPreviewing;
  const canHide =
    canHideEndedAuthorization(session.effectiveRole) && !session.isPreviewing;
  const canManageMeta =
    canManageEndedAuthorizationMeta(session.effectiveRole) && !session.isPreviewing;

  return (
    <main className="px-6 py-10">
      <h1 className="text-2xl font-semibold text-brand-black">Ended Authorizations</h1>
      <p className="mt-2 max-w-3xl text-sm text-brand-black/75">
        Track authorizations that have ended or expire within 10 days (America/New_York). Clients
        with a newer active authorization on any service are excluded.{" "}
        {canActivate
          ? "Activate a new authorization from a row to renew coverage."
          : canHide
            ? "Vocational directors can hide or unhide rows; activation and Mark requested stay limited to Super Admin, Admin, Operations Specialist, and Accounts."
            : "Directors can view and export; activation is limited to Super Admin, Admin, Operations Specialist, and Accounts."}
      </p>
      <EndedAuthorizationsWorkspace
        canActivate={canActivate}
        canHide={canHide}
        canManageMeta={canManageMeta}
        serviceOptions={serviceOptions}
      />
    </main>
  );
}
