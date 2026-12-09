import {
  createServerClient,
  isCounselorRole,
  isFieldSpecialistRole,
  isGvraSupervisorRole,
  isSupervisorRole,
} from "@wayfinder/supabase";
import { canViewClientProfiles, isDirectorRole } from "@wayfinder/supabase/roles";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  gvraSupervisorCanAccessCounselor,
  loadGvraSupervisorOfficeIds,
} from "@/lib/gvra-supervisor-portal-data";
import { getAppSession, type AppSession } from "@wayfinder/supabase/preview-server";
import { previewMayViewClient } from "@wayfinder/supabase/preview-policy";
import { notFound, redirect } from "next/navigation";
import { esIsAssignedToClient } from "@/lib/es-caseload-data";
import { directorCanAccessClient } from "@/lib/director-client-access";
import { clientInSupervisorScope, loadSupervisorScope } from "@/lib/supervisor-client-scope";

async function loadClientIsDemo(clientId: string): Promise<boolean | null> {
  let admin;
  try {
    admin = createServiceRoleClient();
  } catch {
    return null;
  }
  const { data: client } = await admin
    .from("clients")
    .select("is_demo")
    .eq("id", clientId)
    .maybeSingle();
  return (client?.is_demo as boolean | null | undefined) ?? null;
}

async function enforcePreviewDemoClientsOnly(
  session: AppSession,
  clientId: string
): Promise<boolean> {
  if (!session.demoClientsOnly) return true;
  const isDemo = await loadClientIsDemo(clientId);
  return previewMayViewClient({ demoClientsOnly: true, clientIsDemo: isDemo });
}

export async function requireAppSession(): Promise<AppSession> {
  const session = await getAppSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

export async function resolveCounselorForSession(session: AppSession) {
  if (!isCounselorRole(session.effectiveRole)) {
    return null;
  }

  const supabase = await createServerClient();
  const { data } = await supabase
    .from("counselors")
    .select("id, full_name")
    .eq("user_id", session.effectiveUserId)
    .maybeSingle();

  return data;
}

export async function requireCounselorSession() {
  const session = await requireAppSession();
  if (!isCounselorRole(session.effectiveRole)) {
    notFound();
  }

  const counselorRow = await resolveCounselorForSession(session);
  if (!counselorRow) {
    return { session, counselorRow: null as null };
  }

  return { session, counselorRow };
}

export async function requireGvraSupervisorSession() {
  const session = await requireAppSession();
  if (!isGvraSupervisorRole(session.effectiveRole)) {
    notFound();
  }
  return { session };
}

export async function requireGvraSupervisorCounselorAccess(
  session: AppSession,
  counselorId: string
) {
  let admin;
  try {
    admin = createServiceRoleClient();
  } catch {
    notFound();
  }

  const allowed = await gvraSupervisorCanAccessCounselor(
    admin,
    session.effectiveUserId,
    counselorId
  );
  if (!allowed) {
    notFound();
  }

  const { data: counselorRow } = await admin
    .from("counselors")
    .select("id, full_name, user_id")
    .eq("id", counselorId)
    .maybeSingle();

  if (!counselorRow) {
    notFound();
  }

  return { admin, counselorRow };
}

export async function loadGvraSupervisorOfficesForSession(session: AppSession) {
  let admin;
  try {
    admin = createServiceRoleClient();
  } catch {
    return { admin: null, officeIds: [] as string[] };
  }
  const officeIds = await loadGvraSupervisorOfficeIds(admin, session.effectiveUserId);
  return { admin, officeIds };
}

export async function requireEsClientAccess(session: AppSession, clientId: string) {
  if (!isFieldSpecialistRole(session.effectiveRole)) {
    return false;
  }

  if (session.isTrainingDemoHandoff) {
    return trainingHandoffMayAccessDemoClient(session, clientId);
  }

  const assigned = await esIsAssignedToClient(session.effectiveUserId, clientId);
  if (!assigned) {
    return false;
  }

  if (session.demoClientsOnly) {
    return enforcePreviewDemoClientsOnly(session, clientId);
  }

  const isDemo = await loadClientIsDemo(clientId);
  if (isDemo === true) {
    return false;
  }
  return true;
}

export async function requireSupervisorClientAccess(session: AppSession, clientId: string) {
  if (!isSupervisorRole(session.effectiveRole)) {
    return false;
  }

  if (!(await enforcePreviewDemoClientsOnly(session, clientId))) {
    return false;
  }

  let admin;
  try {
    admin = createServiceRoleClient();
  } catch {
    return false;
  }

  const scope = await loadSupervisorScope(admin, session.effectiveUserId);
  return clientInSupervisorScope(admin, scope, clientId);
}

async function trainingHandoffMayAccessDemoClient(
  session: AppSession,
  clientId: string
): Promise<boolean> {
  if (!session.isTrainingDemoHandoff) return true;
  let admin;
  try {
    admin = createServiceRoleClient();
  } catch {
    return false;
  }
  const { data: client } = await admin
    .from("clients")
    .select("is_demo")
    .eq("id", clientId)
    .maybeSingle();
  if (!client?.is_demo) return false;
  return esIsAssignedToClient(session.effectiveUserId, clientId);
}

export async function requireStaffClientAccess(session: AppSession, clientId: string) {
  if (session.isTrainingDemoHandoff) {
    return trainingHandoffMayAccessDemoClient(session, clientId);
  }
  if (isFieldSpecialistRole(session.effectiveRole)) {
    return requireEsClientAccess(session, clientId);
  }
  if (isSupervisorRole(session.effectiveRole)) {
    const directAssignee = await esIsAssignedToClient(session.effectiveUserId, clientId);
    if (directAssignee) {
      return true;
    }
    return requireSupervisorClientAccess(session, clientId);
  }
  if (isDirectorRole(session.effectiveRole)) {
    let admin;
    try {
      admin = createServiceRoleClient();
    } catch {
      return false;
    }
    return directorCanAccessClient(admin, session.effectiveRole, clientId);
  }
  return false;
}

/** Assigned casework or org-wide view-only (Accounts, Hospitality, HR, Admin). */
export async function requireStaffClientViewAccess(session: AppSession, clientId: string) {
  if (!(await enforcePreviewDemoClientsOnly(session, clientId))) {
    return false;
  }
  if (canViewClientProfiles(session.effectiveRole)) {
    return true;
  }
  return requireStaffClientAccess(session, clientId);
}
