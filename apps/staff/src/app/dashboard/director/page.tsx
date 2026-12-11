import Link from "next/link";
import { buildRendezvousAppUrl } from "@wayfinder/branding";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import {
  isDirectorRole,
  isTransitionDirectorRole,
  isVocationalDirectorRole,
  roleDisplayName,
  staffHomePath,
} from "@wayfinder/supabase/roles";
import { directorVisibleStaffRoles } from "@wayfinder/supabase/director-scope";
import { redirect } from "next/navigation";
import { DirectorMyCaseload } from "@/components/director-my-caseload";
import { loadDirectorAssignedCaseload } from "@/lib/director-my-caseload-data";

export default async function DirectorHomePage() {
  const session = await getAppSession();
  if (!session) redirect("/login");
  const role = session.effectiveRole;
  if (!isDirectorRole(role)) {
    redirect(staffHomePath(role));
  }

  const scopeRoles = directorVisibleStaffRoles(role);
  const scopeLabels = scopeRoles.map((r) => roleDisplayName(r)).join(", ");

  let myCaseload: Awaited<ReturnType<typeof loadDirectorAssignedCaseload>> = [];
  if (isVocationalDirectorRole(role)) {
    try {
      const admin = createServiceRoleClient();
      myCaseload = await loadDirectorAssignedCaseload(admin, session.effectiveUserId);
    } catch {
      myCaseload = [];
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-10 sm:px-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-black/50">
          Director oversight
        </p>
        <h1 className="mt-1 text-3xl font-bold text-brand-green">{roleDisplayName(role)}</h1>
        <p className="mt-3 text-brand-black/70">
          {isVocationalDirectorRole(role) ? (
            <>
              You can see and edit all vocational cases — above supervisors, Transition Specialists,
              and Employment Specialists — including unassigned clients. Change specialist and
              supervisor assignments from client profiles. Contact logs, time entries, and KRA
              numbers for{" "}
              <span className="font-medium text-brand-black">{scopeLabels}</span> stay in scope.
              Submit Reports covers any client. Admin, user management, and Accounts-only
              authorization edits stay blocked.
            </>
          ) : (
            <>
              You can review and edit caseloads, contact logs, time entries, and KRA numbers for{" "}
              <span className="font-medium text-brand-black">{scopeLabels}</span>
              {isTransitionDirectorRole(role)
                ? ", plus Pre-ETS schools, groups, and instructor assignments"
                : ""}
              . Admin, user management, and Accounts-only authorization edits stay blocked.
            </>
          )}
        </p>
      </div>

      {isVocationalDirectorRole(role) ? <DirectorMyCaseload clients={myCaseload} /> : null}

      <ul className="space-y-3">
        <li>
          <Link
            href="/dashboard/clients"
            className="block rounded-2xl border border-brand-green/20 bg-white px-5 py-4 font-semibold text-brand-green shadow-sm hover:border-brand-green/40"
          >
            Clients &amp; caseloads
          </Link>
        </li>
        <li>
          <Link
            href="/dashboard/billable-hours"
            className="block rounded-2xl border border-brand-green/20 bg-white px-5 py-4 font-semibold text-brand-green shadow-sm hover:border-brand-green/40"
          >
            Billable hours / KRA
          </Link>
        </li>
        {isTransitionDirectorRole(role) ? (
          <li>
            <Link
              href="/dashboard/pre-ets"
              className="block rounded-2xl border border-brand-green/20 bg-white px-5 py-4 font-semibold text-brand-green shadow-sm hover:border-brand-green/40"
            >
              Pre-ETS
            </Link>
          </li>
        ) : null}
        {isVocationalDirectorRole(role) ? (
          <li className="rounded-2xl border border-dashed border-brand-green/25 bg-brand-green/5 px-5 py-4 text-sm text-brand-black/65">
            Vocational services in scope: supported employment, IJP, WRT, and job coaching via client
            and billable-hour views. Reassign specialists and supervisor links on any case. You can
            create contact logs and submit/export progress reports for any client. IJP attestations
            still require the client to be assigned to you.
          </li>
        ) : null}
        <li>
          <a
            href={buildRendezvousAppUrl("/calendar")}
            target="_blank"
            rel="noopener noreferrer"
            className="block rounded-2xl border border-brand-green/20 bg-white px-5 py-4 font-semibold text-brand-green shadow-sm hover:border-brand-green/40"
          >
            Rendezvous Team Calendar
          </a>
        </li>
      </ul>
    </main>
  );
}
