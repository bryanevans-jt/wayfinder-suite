import { ReferralQueueWorkspace } from "@/components/referral-queue-workspace";
import {
  canCreateOrActivateClients,
  canManageReferrals,
} from "@wayfinder/supabase/referral-intake";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import { staffHomePath } from "@wayfinder/supabase/roles";
import { redirect } from "next/navigation";

export default async function ReferralsPage() {
  const session = await getAppSession();
  if (!session || !canManageReferrals(session.effectiveRole)) {
    redirect(staffHomePath(session?.effectiveRole ?? null));
  }

  const canCreateActivate = canCreateOrActivateClients(session.effectiveRole);

  return (
    <main className="px-6 py-10">
      <h1 className="text-2xl font-semibold text-brand-black">Referral Queue</h1>
      <p className="mt-2 max-w-3xl text-sm text-brand-black/75">
        This queue is for <strong>open referrals only</strong> (new, pending authorization, and
        optionally active pipeline rows when you turn on Include Active Referrals). Completed or
        closed clients do not appear here
        {canCreateActivate ? (
          <>
            {" "}
            — use <strong>Begin New Service (returning client)</strong> below to start a new
            enrollment for someone who finished a prior service
          </>
        ) : null}
        . Only Super Admin, Admin, and Operations Specialist may create or activate clients.
      </p>
      <ReferralQueueWorkspace />
    </main>
  );
}
