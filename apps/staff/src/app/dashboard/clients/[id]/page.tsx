import {
  buildClientActivityFeed,
  clientDisplayName,
  displayServiceCatalogName,
  isTraditionalSupportedEmploymentService,
  normalizeEmploymentGoal,
} from "@wayfinder/branding";
import { StaffClientActivityTimeline } from "@/components/staff-client-activity-timeline";
import {
  buildClientActivityFkIds,
  createServerClient,
  isFieldSpecialistRole,
  isSupervisorRole,
  listContactLogsForClientIds,
} from "@wayfinder/supabase";
import {
  listContactLogLinkedTimeEntries,
  mapContactLogTimelineBilledHours,
} from "@wayfinder/supabase/contact-log-billed-hours";
import { isArchivedClient, isPendingArchive } from "@wayfinder/supabase/client-archive";
import {
  canAssignClientEs,
  canEditClientIntakeAppointment,
  canLogHospitalityCheckIns,
  canOverseeFormalReportSubmissions,
  canViewClientProfiles,
  isAdminTierRole,
  canViewStaffOnlyClientNotes,
  canViewStaffOnlyDisabilityHistory,
  canEditStaffOnlyDisabilityHistory,
  canWriteStaffOnlyClientNotes,
  staffHomePath,
} from "@wayfinder/supabase/roles";
import { formatLocalDate, loadActiveActivityTypes, filterClientContactActivityTypes } from "@wayfinder/supabase/es-time-tracking";
import { loadIntakeAppointmentsAsMeetings } from "@wayfinder/supabase/hospitality-intake-activity";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAppSession, requireStaffClientAccess } from "@/lib/app-session";
import { esIsAssignedToClient, getEsCaseloadAdmin } from "@/lib/es-caseload-data";
import { portalPathForRole } from "@/lib/staff-nav";
import { findEmployerMatches } from "@/lib/employer-matching";
import { loadHospitalityIntakeOptions } from "@/lib/hospitality-intake-options";
import { loadStaffNameById } from "@/lib/staff-names";
import { supabaseEmbedName } from "@/lib/supabase-embed";
import { resolveSupervisorUserIdForFieldSpecialist } from "@wayfinder/supabase/referral-field-specialists";
import { ClientProfileForm, type ClientProfileData } from "@/components/client-profile-form";
import { ClientEsAssignmentPanel } from "@/components/client-es-assignment-panel";
import { ClientIntakeAppointmentPanel } from "@/components/client-intake-appointment-panel";
import { ClientIntakeCompletedBanner } from "@/components/client-intake-completed-banner";
import { ClientIntakeSchedulePanel } from "@/components/client-intake-schedule-panel";
import { EmployerMatchPanel } from "@/components/employer-match-panel";
import { ClientDisabilityHistoryPanel } from "@/components/client-disability-history-panel";
import { ClientAuthorizedHoursPanel } from "@/components/client-authorized-hours-panel";
import {
  ClientAuthorizationsPanel,
  type ClientAuthorizationListItem,
} from "@/components/client-authorizations-panel";
import { ClientAuthorizationHoursBanner } from "@/components/client-authorization-hours-banner";
import { ClientAuthorizationWarningBanner } from "@/components/client-authorization-warning-banner";
import { ClientStaffNotesPanel } from "@/components/client-staff-notes-panel";
import {
  authorizationIsComplete,
  buildProfileAuthorizationDisplayItem,
  canManageAuthorizationCompletion,
  roleMayCorrectAuthorizationEndDate,
  roleMayBootstrapClientAuthorization,
  roleMayCorrectAuthorizationNumber,
  roleMayCorrectAuthorizedHours,
} from "@wayfinder/supabase/authorization-completion";
import { syncClientAuthorizationWarnings } from "@wayfinder/supabase/authorization-warnings";
import {
  canAddClientAuthorization,
  canViewClientAuthorizedHoursFields,
  serviceAllowsAuthorizationHoursAndEndDateFields,
} from "@wayfinder/supabase/referral-authorization-fields";
import {
  currentAuthorizationFromRows,
  loadClientAuthorizations,
  loadAuthorizationPresentRatioForPeriod,
  mapAuthorizationRowsToPeriods,
} from "@wayfinder/supabase/client-authorizations";
import {
  buildCompleteDismissedContactLogClientProps,
  buildContactLogLockClientProps,
  evaluateClientContactLogLock,
  evaluateCompleteDismissedContactLogEligibility,
} from "@wayfinder/supabase/client-authorization-lock";
import {
  authorizationCoversToday,
  autoRevokeContactLogExceptionIfAuthCoversToday,
  findBillableEntriesNotCoveredByAuthorizations,
  isContactLogExceptionEffectivelyActive,
  listContactLogExceptionsForClient,
  loadActiveContactLogException,
  roleMayManageContactLogExceptions,
} from "@wayfinder/supabase/contact-log-exceptions";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { HospitalityCheckInPanel } from "@/components/hospitality-check-in-panel";
import { ClientContactLogExceptionPanel } from "@/components/client-contact-log-exception-panel";
import { ClientUncountedTimeEntriesNote } from "@/components/client-uncounted-time-entries-note";
import { ClientJobStartDateForm } from "./client-job-start-date-form";
import { ClientApplicationForm } from "./client-application-form";
import { ClientContactLogForm } from "./client-contact-log-form";
import { ClientMeetingForm } from "./client-meeting-form";
import { ClientStageForm } from "./client-stage-form";
import { NaturalSupportPanel } from "./natural-support-panel";
import { ClientActivityReportPanel } from "@/components/client-activity-report-panel";
import { SubmittedFormalReportsPanel } from "@/components/submitted-formal-reports-panel";
import { ClientAccessDenied } from "@/components/client-access-denied";
import { IjpClientSignatureSection } from "@/components/ijp-client-signature-section";
import { SeClientTimesheetSignatureSection } from "@/components/se-client-timesheet-signature-section";
import { canAccessIjpClientSignature } from "@/lib/ijp-field-access";
import { loadIjpSignatureUiStatus } from "@/lib/ijp-attestation-status";
import { canAccessSeTimesheetSignature } from "@/lib/se-timesheet-signature-access";
import { ServiceEpisodeBadges } from "@/components/service-episode-badges";
import { VocationalServiceRenderedExportPanel } from "@/components/vocational-service-rendered-export-panel";
import { loadEarlierEnrollmentNotesBlocks } from "@/lib/earlier-enrollment-notes";
import { ClientPriorEnrollmentPanel } from "@/components/client-prior-enrollment-panel";
import { canLinkPriorEnrollment } from "@wayfinder/supabase/prior-enrollment-link";
import { loadClientEpisodeContext } from "@/lib/client-episode-data";
import { resolveTimesheetPriorClientViewAccess } from "@/lib/timesheet-client-access";
import { monthLabelFromKey } from "@/lib/es-time-data";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ month?: string; es?: string }>;
};

type ClientDetailRow = {
  id: string;
  user_id: string | null;
  profile_id: string | null;
  full_name: string | null;
  contact_email: string | null;
  current_service_id: string | null;
  current_stage_id: string | null;
  office_id: string | null;
  counselor_id: string | null;
  supervisor_user_id: string | null;
  job_start_date: string | null;
  home_address_line1: string | null;
  home_address_line2: string | null;
  home_city: string | null;
  home_state: string | null;
  home_zip: string | null;
  home_latitude: number | null;
  home_longitude: number | null;
  primary_phone: string | null;
  secondary_phone: string | null;
  employment_goal_primary: string | null;
  employment_goal_primary_other: string | null;
  employment_goal_secondary: string | null;
  employment_goal_secondary_other: string | null;
  prior_client_id?: string | null;
  intake_status?: string | null;
  intake_scheduling_needed?: boolean | null;
  disability_history?: string | null;
  authorization_number?: string | null;
  authorized_hours?: number | null;
  authorization_end_date?: string | null;
  created_at?: string | null;
  archived_at?: string | null;
};

const CLIENT_SELECT_FULL =
  "id, user_id, profile_id, full_name, contact_email, current_service_id, current_stage_id, office_id, counselor_id, supervisor_user_id, job_start_date, home_address_line1, home_address_line2, home_city, home_state, home_zip, home_latitude, home_longitude, primary_phone, secondary_phone, employment_goal_primary, employment_goal_primary_other, employment_goal_secondary, employment_goal_secondary_other, prior_client_id, intake_status, intake_scheduling_needed, disability_history, authorization_number, authorized_hours, authorization_end_date, created_at, archived_at";

const CLIENT_SELECT_FULL_WITHOUT_AUTH_HOURS = CLIENT_SELECT_FULL.replace(
  ", authorized_hours, authorization_end_date",
  ""
);

const CLIENT_SELECT_CORE =
  "id, user_id, profile_id, contact_email, current_service_id, current_stage_id, office_id, counselor_id, supervisor_user_id, home_address_line1, home_address_line2, home_city, home_state, home_zip, home_latitude, home_longitude, primary_phone, secondary_phone, employment_goal_primary, employment_goal_primary_other, employment_goal_secondary, employment_goal_secondary_other";

async function loadClientDetailRow(
  admin: NonNullable<ReturnType<typeof getEsCaseloadAdmin>>,
  clientId: string
): Promise<ClientDetailRow | null> {
  const full = await admin.from("clients").select(CLIENT_SELECT_FULL).eq("id", clientId).maybeSingle();
  if (!full.error && full.data) {
    return full.data as ClientDetailRow;
  }

  const message = full.error?.message ?? "";
  if (!/does not exist|Could not find the '|schema cache/i.test(message) && full.error) {
    return null;
  }

  if (/authorized_hours|authorization_end_date/i.test(message)) {
    const withoutAuth = await admin
      .from("clients")
      .select(CLIENT_SELECT_FULL_WITHOUT_AUTH_HOURS)
      .eq("id", clientId)
      .maybeSingle();
    if (!withoutAuth.error && withoutAuth.data) {
      return {
        ...(withoutAuth.data as unknown as ClientDetailRow),
        authorized_hours: null,
        authorization_end_date: null,
      };
    }
  }

  const core = await admin.from("clients").select(CLIENT_SELECT_CORE).eq("id", clientId).maybeSingle();
  if (core.error || !core.data) {
    return null;
  }

  return {
    ...(core.data as Omit<ClientDetailRow, "full_name" | "job_start_date" | "archived_at">),
    full_name: null,
    job_start_date: null,
    authorized_hours: null,
    authorization_end_date: null,
    archived_at: null,
  };
}

export default async function EsClientDetailPage({ params, searchParams }: PageProps) {
  const { id: clientId } = await params;
  const timesheetQuery = await searchParams;

  const session = await requireAppSession();
  const role = session.effectiveRole;

  const auditPreview = session.isPreviewing;

  const supabase = await createServerClient();

  const admin = getEsCaseloadAdmin();
  if (!admin) {
    notFound();
  }

  let activities = await loadActiveActivityTypes(admin).catch(() => []);

  const now = new Date();
  const reportDefaultFrom = formatLocalDate(new Date(now.getFullYear(), now.getMonth(), 1));
  const reportDefaultTo = formatLocalDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));

  const client = await loadClientDetailRow(admin, clientId);
  if (!client) {
    notFound();
  }

  const hasWriteAccess = await requireStaffClientAccess(session, clientId);
  const priorTimesheetView = await resolveTimesheetPriorClientViewAccess(
    admin,
    session,
    clientId,
    timesheetQuery
  );
  const hasPriorServiceView = priorTimesheetView.allowed;
  const hasOrgView = canViewClientProfiles(role);
  const hasViewAccess = hasWriteAccess || hasOrgView || hasPriorServiceView;
  if (!hasViewAccess) {
    return <ClientAccessDenied />;
  }

  // Archived profiles stay open for assigned specialists so they can file owed
  // monthly reports, but casework edits are otherwise read-only.
  // Timesheet prior-service access is always view-only (never grants write).
  const clientArchived = isArchivedClient(client.archived_at);
  const clientPendingArchive = isPendingArchive(client.archived_at);
  const archiveLocksCasework = clientArchived || clientPendingArchive;
  const canWriteCasework = hasWriteAccess && !auditPreview && !archiveLocksCasework;
  const showCaseworkUi = hasViewAccess && (hasWriteAccess || auditPreview);
  const formReadOnly = auditPreview || !hasWriteAccess || archiveLocksCasework;
  const readOnly = !canWriteCasework;
  const timesheetMonthLabel = priorTimesheetView.monthKey
    ? monthLabelFromKey(priorTimesheetView.monthKey)
    : null;

  const ijpSignatureAccess = await canAccessIjpClientSignature(admin, {
    role,
    userId: session.effectiveUserId,
    clientId: client.id as string,
  });
  const ijpCanCollect =
    ijpSignatureAccess && (canWriteCasework || isAdminTierRole(role)) && !auditPreview;
  const ijpSignatureStatus = ijpCanCollect
    ? await loadIjpSignatureUiStatus(admin, client.id as string)
    : null;

  const seSignatureAccess =
    (canWriteCasework || isAdminTierRole(role)) && !auditPreview
      ? await canAccessSeTimesheetSignature(admin, {
          role,
          userId: session.effectiveUserId,
          clientId: client.id as string,
        })
      : false;

  const profileData: ClientProfileData = {
    contact_email: client.contact_email as string | null,
    home_address_line1: client.home_address_line1 as string | null,
    home_address_line2: client.home_address_line2 as string | null,
    home_city: client.home_city as string | null,
    home_state: client.home_state as string | null,
    home_zip: client.home_zip as string | null,
    home_latitude: client.home_latitude as number | null,
    home_longitude: client.home_longitude as number | null,
    primary_phone: client.primary_phone as string | null,
    secondary_phone: client.secondary_phone as string | null,
    employment_goal_primary: client.employment_goal_primary as string | null,
    employment_goal_primary_other: client.employment_goal_primary_other as string | null,
    employment_goal_secondary: client.employment_goal_secondary as string | null,
    employment_goal_secondary_other: client.employment_goal_secondary_other as string | null,
  };

  const clientProfileId = (client.user_id ?? client.profile_id) as string | null;
  const { data: clientProfile } = clientProfileId
    ? await admin.from("profiles").select("full_name").eq("id", clientProfileId).maybeSingle()
    : { data: null as { full_name: string | null } | null };

  const displayName = clientDisplayName({
    full_name: client.full_name ?? clientProfile?.full_name ?? null,
    contact_email: client.contact_email,
    id: client.id,
  });

  const { data: esProfile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", session.effectiveUserId)
    .maybeSingle();
  const esDisplayName = (esProfile?.full_name as string | null) ?? null;

  const [
    { data: service },
    { data: stage },
    { data: office },
    { data: counselor },
    { data: milestones },
    { data: employersRaw },
    { data: employerDirectory },
    { data: esAssignment },
    hospitalityOptions,
  ] = await Promise.all([
    client.current_service_id
      ? admin.from("services").select("name").eq("id", client.current_service_id).maybeSingle()
      : Promise.resolve({ data: null as { name: string } | null }),
    client.current_stage_id
      ? admin
          .from("service_milestones")
          .select("title")
          .eq("id", client.current_stage_id)
          .maybeSingle()
      : Promise.resolve({ data: null as { title: string } | null }),
    client.office_id
      ? admin.from("offices").select("name").eq("id", client.office_id).maybeSingle()
      : Promise.resolve({ data: null as { name: string } | null }),
    client.counselor_id
      ? admin.from("counselors").select("full_name").eq("id", client.counselor_id).maybeSingle()
      : Promise.resolve({ data: null as { full_name: string } | null }),
    client.current_service_id
      ? admin
          .from("service_milestones")
          .select("id, title, order_index")
          .eq("service_id", client.current_service_id)
          .order("order_index", { ascending: true })
      : Promise.resolve({ data: [] as { id: string; title: string; order_index: number }[] }),
    admin
      .from("employers")
      .select(
        "id, name, status, city, state, latitude, longitude, position_need_primary, position_need_primary_other, position_need_secondary, position_need_secondary_other"
      )
      .eq("status", "active"),
    admin.from("employers").select("id, name").eq("status", "active").order("name"),
    admin
      .from("es_client_assignments")
      .select("es_user_id")
      .eq("client_id", client.id)
      .limit(1),
    canAssignClientEs(role)
      ? loadHospitalityIntakeOptions(admin)
      : Promise.resolve({
          esUsers: [] as {
            id: string;
            name: string;
            role: "es" | "transition_specialist" | "supervisor";
          }[],
        }),
  ]);

  const assignedEsUserId =
    (((esAssignment as { es_user_id?: string }[] | null)?.[0]?.es_user_id as string | undefined) ??
      null);
  let supervisorUserId =
    ((client.supervisor_user_id as string | null) ?? "").trim() || null;
  if (!supervisorUserId && assignedEsUserId) {
    supervisorUserId = await resolveSupervisorUserIdForFieldSpecialist(
      admin,
      assignedEsUserId,
      (client.office_id as string | null) ?? null
    );
  }
  const staffNameIds = [assignedEsUserId, supervisorUserId].filter(
    (id): id is string => Boolean(id)
  );
  const staffNames =
    staffNameIds.length > 0
      ? await loadStaffNameById(admin, staffNameIds, "Staff")
      : new Map<string, string>();
  const assignedEsName = assignedEsUserId
    ? (staffNames.get(assignedEsUserId) ?? "Employment Specialist")
    : null;
  const supervisorName = supervisorUserId
    ? (staffNames.get(supervisorUserId) ?? "Supervisor")
    : null;

  const milestoneOptions = (milestones ?? []).map((m) => ({
    id: m.id,
    title: m.title,
    order_index: m.order_index,
  }));

  const activityFkIds = buildClientActivityFkIds(client);

  const [
    logs,
    { data: stageEvents },
    { data: applications },
    { data: meetings },
    intakeMeetings,
    { data: intakeTaskRows },
    { data: intakeBillingRow },
  ] = await Promise.all([
      listContactLogsForClientIds(admin, activityFkIds, { orderAscending: true }).catch(() => []),
      admin
        .from("client_stage_events")
        .select("id, created_at, milestone_id, service_milestones(title)")
        .in("client_id", activityFkIds)
        .order("created_at", { ascending: true }),
      admin
        .from("applications")
        .select(
          "id, status, status_other_reason, company_name, notes, created_at, employer_id, employers(name)"
        )
        .in("client_id", activityFkIds)
        .order("created_at", { ascending: true }),
      admin
        .from("client_meeting_requests")
        .select("id, status, starts_at, timezone, location, created_at, service_id, es_user_id")
        .in("client_id", activityFkIds)
        .order("created_at", { ascending: true }),
      loadIntakeAppointmentsAsMeetings(admin, [client.id as string, ...activityFkIds]),
      admin
        .from("hospitality_intake_tasks")
        .select("id, appointment_starts_at, appointment_location, appointment_timezone")
        .eq("client_id", client.id)
        .not("appointment_starts_at", "is", null)
        .order("appointment_starts_at", { ascending: false })
        .limit(1),
      admin
        .from("intake_billings")
        .select("status, ready_at")
        .eq("client_id", client.id)
        .maybeSingle(),
    ]);

  const intakeTask = intakeTaskRows?.[0] ?? null;
  const intakeAppointment = intakeTask?.appointment_starts_at
    ? {
        id: intakeTask.id as string,
        startsAt: intakeTask.appointment_starts_at as string,
        location:
          String(intakeTask.appointment_location ?? "").trim() || "Location to be confirmed",
        timezone:
          String(intakeTask.appointment_timezone ?? "").trim() || "America/New_York",
      }
    : null;

  const meetingServiceIds = [
    ...new Set((meetings ?? []).map((m) => m.service_id).filter(Boolean)),
  ] as string[];
  const meetingEsIds = [...new Set((meetings ?? []).map((m) => m.es_user_id).filter(Boolean))] as string[];

  const [{ data: meetingServices }, { data: meetingEsProfiles }] = await Promise.all([
    meetingServiceIds.length
      ? admin.from("services").select("id, name").in("id", meetingServiceIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    meetingEsIds.length
      ? admin.from("profiles").select("id, full_name").in("id", meetingEsIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
  ]);

  const meetingServiceNameById = new Map((meetingServices ?? []).map((s) => [s.id, s.name]));
  const meetingEsNameById = new Map((meetingEsProfiles ?? []).map((p) => [p.id, p.full_name]));

  const billedByLogId = mapContactLogTimelineBilledHours(
    await listContactLogLinkedTimeEntries(
      admin,
      logs.map((row) => row.id)
    )
  );

  const normalizedLogs = logs.map((row) => ({
    id: row.id,
    created_at: row.created_at,
    public_outcome: row.public_outcome ?? row.outcome,
    notes: row.notes,
    logged_by: row.logged_by,
    billed_hours: billedByLogId.get(row.id) ?? null,
  }));

  const { data: enrollmentMeta } = await admin
    .from("clients")
    .select("id, full_name, contact_email, user_id, profile_id, participant_id, prior_client_id, intake_status, is_demo, archived_at, created_at")
    .eq("id", client.id as string)
    .maybeSingle();
  const earlierEnrollmentBlocks = await loadEarlierEnrollmentNotesBlocks(
    admin,
    (enrollmentMeta as {
      id: string;
      full_name?: string | null;
      contact_email?: string | null;
      user_id?: string | null;
      profile_id?: string | null;
      participant_id?: string | null;
      prior_client_id?: string | null;
      intake_status?: string | null;
      is_demo?: boolean | null;
      archived_at?: string | null;
      created_at?: string | null;
    } | null) ?? {
      id: client.id as string,
      prior_client_id: client.prior_client_id ?? null,
      user_id: client.user_id,
      profile_id: client.profile_id,
      full_name: client.full_name,
      contact_email: client.contact_email,
      created_at: client.created_at ?? null,
    }
  );

  const feed = buildClientActivityFeed({
    logs: normalizedLogs as Parameters<typeof buildClientActivityFeed>[0]["logs"],
    stageEvents: (stageEvents ?? []) as Parameters<
      typeof buildClientActivityFeed
    >[0]["stageEvents"],
    applications: (applications ?? []) as Parameters<
      typeof buildClientActivityFeed
    >[0]["applications"],
    meetings: [
      ...(meetings ?? []).map((m) => ({
        id: m.id as string,
        created_at: m.created_at as string,
        status: m.status as string,
        starts_at: m.starts_at as string,
        location: m.location as string,
        timezone: m.timezone as string,
        service_name: m.service_id
          ? (meetingServiceNameById.get(m.service_id as string) ?? null)
          : null,
        es_name: m.es_user_id ? (meetingEsNameById.get(m.es_user_id as string) ?? null) : null,
      })),
      ...intakeMeetings,
    ],
  });

  const matches = findEmployerMatches(profileData, employersRaw ?? []);
  const missingGoals =
    !normalizeEmploymentGoal(
      profileData.employment_goal_primary,
      profileData.employment_goal_primary_other
    ) &&
    !normalizeEmploymentGoal(
      profileData.employment_goal_secondary,
      profileData.employment_goal_secondary_other
    );
  const missingGeocode =
    profileData.home_latitude == null || profileData.home_longitude == null;

  const employerOptions = (employerDirectory ?? []).map((e) => ({
    id: e.id as string,
    name: e.name as string,
  }));

  const backHref = portalPathForRole(session.effectiveRole) ?? staffHomePath(session.effectiveRole);
  const backLabel = isSupervisorRole(session.effectiveRole)
    ? "Back to supervisor portal"
    : isFieldSpecialistRole(session.effectiveRole)
      ? "Back to clients"
      : "Back";
  const showStaffNotes = canViewStaffOnlyClientNotes(role);
  const showDisabilityHistory = canViewStaffOnlyDisabilityHistory(role);
  const canEditDisabilityHistory =
    canEditStaffOnlyDisabilityHistory(role) && !session.isPreviewing;
  const showAuthorizedHoursFields =
    canViewClientAuthorizedHoursFields(role) &&
    serviceAllowsAuthorizationHoursAndEndDateFields(service?.name ?? null);
  const canAddAuthorization = canAddClientAuthorization(role) && canWriteCasework;
  const canManageAuthCompletion =
    canManageAuthorizationCompletion(role) && !session.isPreviewing;
  const canCorrectAuthEndDate =
    roleMayCorrectAuthorizationEndDate(role) && !session.isPreviewing;
  const canCorrectAuthNumber =
    roleMayCorrectAuthorizationNumber(role) && !session.isPreviewing;
  const canCorrectAuthHours =
    roleMayCorrectAuthorizedHours(role) && !session.isPreviewing;
  const canBootstrapAuthorization =
    roleMayBootstrapClientAuthorization(role) && !session.isPreviewing;
  const canEditPriorEnrollmentLink =
    canLinkPriorEnrollment(role) && !session.isPreviewing;
  const linkedPriorRow = client.prior_client_id
    ? await loadClientDetailRow(admin, client.prior_client_id)
    : null;
  const linkedPriorForPanel = client.prior_client_id
    ? {
        id: client.prior_client_id,
        fullName: linkedPriorRow?.full_name ?? null,
      }
    : null;
  const canWriteNotes = canWriteStaffOnlyClientNotes(role) && !session.isPreviewing;
  const showCheckIns = canLogHospitalityCheckIns(role) || showStaffNotes;
  // Assigned specialists keep formal-report history + launch even when archive locks casework.
  // Timesheet prior-service viewers get the same report tools (read-only profile).
  const showSubmittedFormalReports =
    hasWriteAccess || hasPriorServiceView || canOverseeFormalReportSubmissions(role);
  const showFormalReportLaunch = showCaseworkUi || hasPriorServiceView;
  const canEditEsAssignment = canAssignClientEs(role) && !session.isPreviewing;
  const canEditIntakeAppt =
    canEditClientIntakeAppointment(role) &&
    !session.isPreviewing &&
    (hasWriteAccess || canAssignClientEs(role) || canLogHospitalityCheckIns(role));

  const authorizationRows = showAuthorizedHoursFields
    ? await loadClientAuthorizations(admin, client.id as string)
    : [];
  const currentAuthRow = currentAuthorizationFromRows(authorizationRows);
  const { data: authServiceOptions } = showAuthorizedHoursFields
    ? client.current_service_id
      ? await admin
          .from("services")
          .select("id, name")
          .eq("id", client.current_service_id as string)
      : await admin.from("services").select("id, name").order("name", { ascending: true })
    : { data: [] as { id: string; name: string }[] };
  const todayYmd = localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
  const authorizationList: ClientAuthorizationListItem[] = authorizationRows.map((r) => ({
    id: r.id,
    authorizationNumber: r.authorization_number,
    serviceName: Array.isArray(r.services) ? (r.services[0]?.name ?? null) : (r.services?.name ?? null),
    startDate: r.start_date,
    endDate: r.end_date,
    authorizedHours: r.authorized_hours == null ? null : Number(r.authorized_hours),
    notes: r.notes,
    completedAt: r.completed_at ?? null,
    completionSource: r.completion_source ?? null,
  }));
  if (authorizationList.length === 0 && client.authorization_end_date) {
    const profileItem = buildProfileAuthorizationDisplayItem({
      authorizationNumber: (client.authorization_number as string | null) ?? null,
      serviceName: service?.name ?? null,
      authorizedHours:
        client.authorized_hours == null ? null : Number(client.authorized_hours),
      endDate: client.authorization_end_date,
      createdAtYmd: client.created_at
        ? localDateStringInTz(new Date(client.created_at), STAFF_CLOCK_TIMEZONE)
        : null,
      todayYmd,
    });
    if (profileItem) {
      authorizationList.push(profileItem);
    }
  }
  const currentAuthComplete = authorizationIsComplete(currentAuthRow);

  const authPeriods =
    authorizationRows.length > 0
      ? mapAuthorizationRowsToPeriods(authorizationRows)
      : client.authorization_end_date
        ? [
            {
              startDate: client.created_at
                ? localDateStringInTz(new Date(client.created_at), STAFF_CLOCK_TIMEZONE)
                : todayYmd,
              endDate: client.authorization_end_date.slice(0, 10),
            },
          ]
        : [];
  const contactLogLock = evaluateClientContactLogLock({
    authorizations: authPeriods,
    serviceName: service?.name ?? null,
    todayYmd,
  });
  const authCoversToday = authorizationCoversToday(authPeriods, todayYmd);
  const viewerException = await loadActiveContactLogException(admin, {
    clientId: client.id as string,
    staffUserId: session.effectiveUserId,
  });
  if (viewerException?.id && authCoversToday) {
    await autoRevokeContactLogExceptionIfAuthCoversToday(admin, {
      exceptionId: viewerException.id,
      revokedBy: null,
      authorizationCoversToday: true,
    });
  }
  const contactLogExceptionActive =
    Boolean(viewerException?.id) &&
    isContactLogExceptionEffectivelyActive({
      revokedAt: viewerException?.revoked_at,
      authorizationCoversToday: authCoversToday,
    });
  const viewerAssignedToClient = await esIsAssignedToClient(
    session.effectiveUserId,
    client.id as string
  );
  const completeDismissedContactLogEligibility =
    evaluateCompleteDismissedContactLogEligibility({
      archivedAt: client.archived_at,
      stageTitle: stage?.title ?? null,
      isAssigned: viewerAssignedToClient,
      authorizations: authPeriods,
    });
  const contactLogArchiveCatchUp =
    buildCompleteDismissedContactLogClientProps(completeDismissedContactLogEligibility);
  const contactLogLockClient =
    contactLogArchiveCatchUp ??
    buildContactLogLockClientProps({
      role,
      lock: contactLogLock,
      authorizations: authPeriods,
      exceptionActive: contactLogExceptionActive,
    });
  const contactLogFormReadOnly =
    formReadOnly && !completeDismissedContactLogEligibility.canAddContactLogs;

  const canManageContactLogExceptions =
    roleMayManageContactLogExceptions(role) && !auditPreview && !session.isPreviewing;
  const contactLogExceptionRows = canManageContactLogExceptions
    ? await listContactLogExceptionsForClient(admin, client.id as string)
    : [];
  const exceptionStaffIds = [
    ...new Set(contactLogExceptionRows.map((r) => r.staff_user_id).filter(Boolean)),
  ];
  const exceptionStaffNames =
    exceptionStaffIds.length > 0
      ? await loadStaffNameById(admin, exceptionStaffIds)
      : new Map<string, string>();

  const { data: recentTimeEntries } = await admin
    .from("es_time_entries")
    .select("id, service_date, duration_minutes, status")
    .eq("client_id", client.id as string)
    .gte("service_date", "2026-12-01")
    .order("service_date", { ascending: false })
    .limit(200);
  const uncountedEntries = findBillableEntriesNotCoveredByAuthorizations({
    authorizations: authPeriods,
    entries: (recentTimeEntries ?? []) as Array<{
      id: string;
      service_date: string | null;
      duration_minutes: number;
      status: string | null;
    }>,
  });

  const authorizationStartDate = currentAuthRow?.start_date ?? null;
  const authorizationEndDate =
    currentAuthRow?.end_date ?? client.authorization_end_date ?? null;
  const authorizedHoursForBanner =
    currentAuthRow?.authorized_hours != null
      ? Number(currentAuthRow.authorized_hours)
      : client.authorized_hours == null
        ? null
        : Number(client.authorized_hours);

  const authorizationWarning =
    showAuthorizedHoursFields
      ? await syncClientAuthorizationWarnings(admin, {
          clientId: client.id as string,
          authorizedHours: authorizedHoursForBanner,
          authorizationEndDate,
          authorizationStartDate,
          authorizationId: currentAuthRow?.id ?? null,
          serviceName: service?.name ?? null,
          clientName: displayName,
          notify: !session.isPreviewing && !auditPreview,
        })
      : null;

  const showAuthorizationHoursUsage =
    showAuthorizedHoursFields &&
    authorizedHoursForBanner != null &&
    Number.isFinite(authorizedHoursForBanner) &&
    Boolean((authorizationStartDate ?? "").trim());

  const authorizationPresentStats = showAuthorizationHoursUsage
    ? await loadAuthorizationPresentRatioForPeriod(admin, {
        clientId: client.id as string,
        startDate: authorizationStartDate as string,
        endDate: authorizationEndDate,
      })
    : null;

  const episodeContext = await loadClientEpisodeContext(client.id as string);
  const exportEpisode = episodeContext.currentEpisode ?? episodeContext.activeEpisodes[0] ?? null;

  const intakeBillingStatus = (intakeBillingRow?.status as string | null) ?? null;
  const intakeReadyAt = (intakeBillingRow?.ready_at as string | null) ?? null;
  const intakeBillingComplete =
    intakeBillingStatus === "ready_to_bill" ||
    intakeBillingStatus === "billed" ||
    intakeBillingStatus === "paid";
  const intakeSchedulingNeeded =
    (client as ClientDetailRow).intake_scheduling_needed !== false && !intakeBillingComplete;

  return (
    <main className="px-6 py-10">
      <Link
        href={backHref}
        className="text-sm font-medium text-brand-green hover:underline"
      >
        ← {backLabel}
      </Link>

      <header className="mt-6 border-b border-neutral-200 pb-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold text-brand-black">{displayName}</h1>
          {clientArchived ? (
            <span className="rounded-full bg-neutral-200 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-brand-black/60">
              Archived
            </span>
          ) : clientPendingArchive ? (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-amber-900">
              Closing
            </span>
          ) : null}
          {currentAuthComplete ? (
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-emerald-900">
              Service complete
            </span>
          ) : null}
        </div>
        {archiveLocksCasework && hasWriteAccess && !auditPreview ? (
          <p className="mt-3 max-w-2xl text-sm text-brand-black/70">
            {completeDismissedContactLogEligibility.canAddContactLogs
              ? "This client is Complete or Dismissed. Profile details stay view-only, but the assigned team member can still add contact logs for service dates inside an authorization that has both a start and end date. You can also open official monthly reporting from Generate Activity Report below."
              : "This client is archived. Profile details are view-only — you can still open official monthly reporting from Generate Activity Report below."}
          </p>
        ) : null}
        {hasPriorServiceView && !hasWriteAccess && !auditPreview ? (
          <p className="mt-3 max-w-2xl rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-brand-black/80">
            View-only from your {timesheetMonthLabel ?? "selected"} timesheet — you are not the
            current assignee. You can review history and open official reporting for that month;
            casework edits stay with the assigned specialist.
          </p>
        ) : null}
        <dl className="mt-4 grid max-w-2xl gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-medium text-brand-black/55">Primary Phone</dt>
            <dd className="text-brand-black">{profileData.primary_phone ?? "—"}</dd>
          </div>
          <div>
            <dt className="font-medium text-brand-black/55">Current Service</dt>
            <dd className="text-brand-black">
              {service?.name ? displayServiceCatalogName(service.name) : "—"}
            </dd>
          </div>
          <div>
            <dt className="font-medium text-brand-black/55">Current Stage</dt>
            <dd className="text-brand-black">{stage?.title ?? "—"}</dd>
          </div>
          <div>
            <dt className="font-medium text-brand-black/55">Office</dt>
            <dd className="text-brand-black">{office?.name ?? "—"}</dd>
          </div>
          <div>
            <dt className="font-medium text-brand-black/55">Counselor</dt>
            <dd className="text-brand-black">{counselor?.full_name ?? "—"}</dd>
          </div>
          <div>
            <dt className="font-medium text-brand-black/55">Employment Specialist</dt>
            <dd className="text-brand-black">{assignedEsName ?? "—"}</dd>
          </div>
          <div>
            <dt className="font-medium text-brand-black/55">Supervisor</dt>
            <dd className="text-brand-black">{supervisorName ?? "—"}</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-brand-black/55">
          {canWriteCasework
            ? "Email is optional in Contact & Employment Goals below — leave it blank for a profile without login, or add it later to create one. Counselor changes are made by a supervisor or admin in the portal."
            : canEditEsAssignment
              ? "You can assign or change the Employment Specialist below. Other profile fields are view-only for your role."
              : "View-only client profile."}
        </p>
        <div className="mt-4 space-y-3">
          <ServiceEpisodeBadges episodes={episodeContext.allEpisodes} />
          {showAuthorizationHoursUsage ? (
            <ClientAuthorizationHoursBanner
              authorizationNumber={
                currentAuthRow?.authorization_number ??
                ((client.authorization_number as string | null) ?? null)
              }
              startDate={(authorizationStartDate as string).slice(0, 10)}
              endDate={authorizationEndDate ? authorizationEndDate.slice(0, 10) : null}
              billedHours={authorizationWarning?.billedHours ?? 0}
              authorizedHours={authorizedHoursForBanner as number}
              presentRatio={authorizationPresentStats?.ratio ?? null}
              presentTotalMinutes={authorizationPresentStats?.totalMinutes ?? 0}
            />
          ) : null}
        </div>
        {showAuthorizedHoursFields ? (
          <ClientAuthorizationWarningBanner evaluation={authorizationWarning} />
        ) : null}
      </header>

      {readOnly && !session.isPreviewing && !canEditEsAssignment && !canEditIntakeAppt ? (
        <p className="mt-6 rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-brand-black/80">
          This profile is view-only for your role.
        </p>
      ) : null}

      {auditPreview ? (
        <p className="mt-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Audit preview — you see the same casework tools this user has; saves are disabled until
          you exit preview.
        </p>
      ) : null}

      {!readOnly && activities.length === 0 ? (
        <p className="mt-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Time tracking is not available yet — run the{" "}
          <code className="text-xs">20260612190000_es_time_tracking.sql</code> migration in Supabase,
          then refresh this page.
        </p>
      ) : null}

      <section className="mt-8 max-w-2xl space-y-6">
        {canAssignClientEs(role) || auditPreview ? (
          <ClientEsAssignmentPanel
            clientId={client.id}
            initialEsUserId={assignedEsUserId}
            esUsers={hospitalityOptions.esUsers}
            canWrite={canEditEsAssignment}
          />
        ) : null}

        {intakeBillingComplete && intakeReadyAt ? (
          <ClientIntakeCompletedBanner completedAt={intakeReadyAt} />
        ) : null}

        {!intakeBillingComplete &&
        intakeSchedulingNeeded &&
        !intakeAppointment &&
        (canEditClientIntakeAppointment(role) || auditPreview) ? (
          <ClientIntakeSchedulePanel clientId={client.id as string} canWrite={canEditIntakeAppt} />
        ) : null}

        {!intakeBillingComplete &&
        intakeSchedulingNeeded &&
        intakeAppointment &&
        (canEditClientIntakeAppointment(role) || auditPreview) ? (
          <ClientIntakeAppointmentPanel
            clientId={client.id}
            appointment={intakeAppointment}
            canWrite={canEditIntakeAppt}
          />
        ) : null}

        <ClientProfileForm clientId={client.id} initial={profileData} readOnly={readOnly} />

        {ijpSignatureStatus?.showCollectSignature ? (
          <div id="ijp-signature">
            <IjpClientSignatureSection clientId={client.id as string} />
          </div>
        ) : null}

        {seSignatureAccess ? (
          <div id="se-timesheet-signature">
            <SeClientTimesheetSignatureSection clientId={client.id as string} />
          </div>
        ) : null}

        <EmployerMatchPanel
          matches={matches}
          missingGoals={missingGoals}
          missingGeocode={missingGeocode}
        />

        {showAuthorizedHoursFields ? (
          <>
            <ClientAuthorizedHoursPanel
              serviceName={service?.name ?? null}
              authorizedHours={
                client.authorized_hours == null ? null : Number(client.authorized_hours)
              }
              authorizationEndDate={client.authorization_end_date ?? null}
              authorizationNumber={(client.authorization_number as string | null) ?? null}
            />
            <ClientAuthorizationsPanel
              clientId={client.id as string}
              defaultServiceId={(client.current_service_id as string | null) ?? null}
              serviceOptions={(authServiceOptions ?? [])
                .filter((s) =>
                  !(client.current_service_id as string | null) ||
                  s.id === (client.current_service_id as string)
                )
                .map((s) => ({
                  id: s.id as string,
                  name: s.name as string,
                }))}
              initialAuthorizations={authorizationList}
              canWrite={canAddAuthorization}
              canManageCompletion={canManageAuthCompletion}
              canCorrectEndDate={canCorrectAuthEndDate}
              canCorrectAuthorizationNumber={canCorrectAuthNumber}
              canCorrectAuthorizedHours={canCorrectAuthHours}
              canBootstrapAuthorization={canBootstrapAuthorization}
              showBeginNewServiceHint={archiveLocksCasework}
            />
            {uncountedEntries.length > 0 ? (
              <ClientUncountedTimeEntriesNote
                entries={uncountedEntries.map((e) => ({
                  serviceDate: e.serviceDate,
                  durationMinutes: e.durationMinutes,
                }))}
              />
            ) : null}
          </>
        ) : null}

        {canManageContactLogExceptions ? (
          <ClientContactLogExceptionPanel
            clientId={client.id as string}
            assignedSpecialist={
              assignedEsUserId
                ? {
                    id: assignedEsUserId,
                    name: assignedEsName ?? "Assigned specialist",
                  }
                : null
            }
            initialExceptions={contactLogExceptionRows.map((r) => ({
              id: r.id,
              staffUserId: r.staff_user_id,
              staffName: exceptionStaffNames.get(r.staff_user_id) ?? "Specialist",
              grantedAt: r.granted_at,
              revokedAt: r.revoked_at,
              note: r.note,
              active: !r.revoked_at,
            }))}
            canWrite={canManageContactLogExceptions}
            authorizationCoversToday={authCoversToday}
          />
        ) : null}

        {canEditPriorEnrollmentLink || client.prior_client_id ? (
          <ClientPriorEnrollmentPanel
            clientId={client.id as string}
            canWrite={canEditPriorEnrollmentLink}
            linkedPrior={linkedPriorForPanel}
          />
        ) : null}

        {showDisabilityHistory ? (
          <ClientDisabilityHistoryPanel
            clientId={client.id as string}
            initialValue={(client as ClientDetailRow).disability_history ?? null}
            canWrite={canEditDisabilityHistory}
          />
        ) : null}

        {showStaffNotes ? (
          <ClientStaffNotesPanel clientId={client.id} canWrite={canWriteNotes} />
        ) : null}

        {showCheckIns ? (
          <HospitalityCheckInPanel
            clientId={client.id}
            canWrite={canLogHospitalityCheckIns(role) && !session.isPreviewing}
          />
        ) : null}

        {showCaseworkUi && client.current_service_id && milestoneOptions.length > 0 ? (
          <fieldset disabled={formReadOnly} className={formReadOnly ? "opacity-95" : undefined}>
            <ClientStageForm
              clientId={client.id}
              milestones={milestoneOptions}
              currentStageId={client.current_stage_id}
            />
          </fieldset>
        ) : showCaseworkUi ? (
          <p className="text-sm text-brand-black/75">
            Assign a service with milestones to this client before you can change their stage.
          </p>
        ) : null}

        {showCaseworkUi ? (
          <ClientContactLogForm
            clientId={client.id}
            activities={filterClientContactActivityTypes(activities)}
            clientName={displayName}
            currentStageTitle={stage?.title ?? null}
            esName={esDisplayName}
            canSubmitVpr={!auditPreview}
            activeEpisodes={episodeContext.activeEpisodes}
            readOnly={contactLogFormReadOnly}
            contactLogLock={contactLogLockClient}
            isTraditionalSe={
              Boolean(service?.name) &&
              isTraditionalSupportedEmploymentService({
                id: (client.current_service_id as string | null) ?? "",
                name: service?.name ?? "",
              })
            }
          />
        ) : null}
        {canWriteCasework && exportEpisode ? (
          <VocationalServiceRenderedExportPanel
            clientId={client.id}
            episodeId={exportEpisode.id}
            defaultEsName={esDisplayName ?? "Employment Specialist"}
            defaultCounselorName={counselor?.full_name ?? "—"}
            serviceName={(service?.name ?? "Service").replace(/\s*\(GA\)\s*$/i, "").trim()}
            clientName={displayName}
          />
        ) : null}
        {showCaseworkUi ? (
          <fieldset disabled={formReadOnly} className={formReadOnly ? "opacity-95" : undefined}>
            <ClientJobStartDateForm
              clientId={client.id}
              initialJobStartDate={client.job_start_date}
            />
          </fieldset>
        ) : null}
        {showCaseworkUi ? (
          <fieldset disabled={formReadOnly} className={formReadOnly ? "opacity-95" : undefined}>
          <ClientApplicationForm
            clientId={client.id}
            employers={employerOptions}
            existing={(applications ?? []).map((a) => ({
              id: a.id as string,
              company_name: a.company_name as string | null,
              employer_id: (a as { employer_id?: string | null }).employer_id ?? null,
              employer_name: supabaseEmbedName(
                (a as { employers?: { name: string } | { name: string }[] | null }).employers
              ),
              status: a.status as string | null,
              status_other_reason: (a as { status_other_reason?: string }).status_other_reason ?? null,
              notes: a.notes as string | null,
            }))}
          />
          </fieldset>
        ) : null}
        {showCaseworkUi ? (
          <fieldset disabled={formReadOnly} className={formReadOnly ? "opacity-95" : undefined}>
            <ClientMeetingForm
              clientId={client.id}
              serviceId={client.current_service_id}
              serviceName={service?.name ?? null}
            />
          </fieldset>
        ) : null}
        {showFormalReportLaunch ? (
          <ClientActivityReportPanel
            clientId={client.id}
            clientName={displayName}
            esName={esDisplayName}
            defaultFrom={
              priorTimesheetView.monthKey
                ? `${priorTimesheetView.monthKey}-01`
                : reportDefaultFrom
            }
            defaultTo={
              priorTimesheetView.monthKey
                ? (() => {
                    const [y, m] = priorTimesheetView.monthKey.split("-").map(Number);
                    return formatLocalDate(new Date(y, m, 0));
                  })()
                : reportDefaultTo
            }
            timesheetMonth={priorTimesheetView.monthKey}
            timesheetEsUserId={priorTimesheetView.sourceEsUserId}
          />
        ) : null}
        {showSubmittedFormalReports ? (
          <SubmittedFormalReportsPanel
            clientId={client.id}
            timesheetMonth={priorTimesheetView.monthKey}
            timesheetEsUserId={priorTimesheetView.sourceEsUserId}
          />
        ) : null}
        {showCaseworkUi ? <NaturalSupportPanel clientId={client.id} /> : null}
      </section>

      <section className="mt-10 max-w-2xl">
        <h2 className="text-lg font-semibold text-brand-green">Activity Timeline</h2>
        <p className="mt-1 text-sm text-brand-black/70">
          Contact notes, applications, and milestone updates — shared with the counselor portal.
        </p>
        <StaffClientActivityTimeline
          feed={feed}
          clientId={client.id}
          currentUserId={session.effectiveUserId}
          allowCorrection={!readOnly}
        />
        {earlierEnrollmentBlocks.length > 0 ? (
          <details className="mt-8 rounded-xl border border-neutral-200 bg-neutral-50 p-4 open:pb-4">
            <summary className="cursor-pointer list-none text-base font-semibold text-brand-black marker:content-none [&::-webkit-details-marker]:hidden">
              Earlier enrollment notes
              <span className="ml-2 text-sm font-normal text-brand-black/60">
                ({earlierEnrollmentBlocks.length} prior
                {earlierEnrollmentBlocks.length === 1 ? "" : "s"} · read-only)
              </span>
            </summary>
            <p className="mt-2 text-sm text-brand-black/70">
              Contact notes from the full earlier enrollment chain (and earlier participant
              enrollments) for this person. Visible to anyone who can view this client, including
              the assigned specialist. Read-only — does not open write access to old records or
              unarchive them, and does not affect this enrollment&apos;s billing or exports.
            </p>
            <div className="mt-4 space-y-6">
              {earlierEnrollmentBlocks.map((block) => (
                <div key={block.clientId}>
                  <h4 className="text-sm font-semibold text-brand-black/80">{block.label}</h4>
                  <StaffClientActivityTimeline
                    feed={block.feed}
                    clientId={block.clientId}
                    currentUserId={session.effectiveUserId}
                    allowCorrection={false}
                  />
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </section>
    </main>
  );
}
