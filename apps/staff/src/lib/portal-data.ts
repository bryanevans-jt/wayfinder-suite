import {
  clientDisplayName,
  dedupeServicesForSelect,
  isTraditionalSupportedEmploymentServiceName,
  resolveStaffDisplayName,
  serviceDisplayName,
} from "@wayfinder/branding";
import {
  buildClientActivityFkIds,
  isAdminTierRole,
  isSuperAdminRole,
  isSupervisorRole,
} from "@wayfinder/supabase";
import { fetchContactLogsWithSchemaFallback, contactLogDisplayText } from "@wayfinder/supabase/contact-logs-query";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { fetchAllPostgrestRows } from "@wayfinder/supabase/postgrest-fetch-all";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import type { PortalTier } from "@wayfinder/supabase/roles";
import {
  compareCaseloadLegacyPriority,
  showLegacyTraditionalSeBadge,
} from "@wayfinder/supabase/legacy-traditional-se";
import { redirect } from "next/navigation";
import {
  collectReferencedOfficeIds,
  filterOfficesForPicker,
  queryAllOffices,
  type OfficeRecord,
} from "@/lib/office-visibility";
import {
  filterSunsetClients,
  filterSunsetCounselors,
  filterSunsetServices,
  retiredMarketContextFromOffices,
  sunsetKeepIdsFromLoadedData,
} from "@/lib/sunset-tn";
import { loadServiceOfferings, toServiceSelectOptions } from "@/lib/service-offerings";
import { loadStaffNameById } from "@/lib/staff-names";
import { loadSupervisorScope } from "@/lib/supervisor-client-scope";
import {
  buildContactLogChangeDetail,
  formatAssignmentChangeDetail,
  type ActivityLogRow,
} from "@/lib/portal-activity-log";
import {
  ES_ASSIGNMENT_CHANGED_EVENT_TYPE,
  mergeAssignmentAuditEvents,
} from "@wayfinder/supabase/es-assignment-audit";

export type { ActivityLogRow } from "@/lib/portal-activity-log";

export async function requirePortalPage(minTier: PortalTier) {
  const session = await getAppSession();
  if (!session) {
    redirect("/login");
  }

  const actorRole = session.actorRole;
  const role = session.isPreviewing ? session.effectiveRole : actorRole;
  const allowed =
    minTier === "super_admin"
      ? isSuperAdminRole(actorRole)
      : minTier === "admin"
        ? isAdminTierRole(actorRole)
        : actorRole === "supervisor" || isAdminTierRole(actorRole);

  if (!allowed) {
    redirect("/dashboard");
  }

  return {
    user: { id: session.effectiveUserId },
    role: role as string,
    demoClientsOnly: session.demoClientsOnly === true,
  };
}

export type PortalBootstrap = {
  offices: {
    id: string;
    name: string;
    city: string | null;
    state: string | null;
    is_hidden: boolean;
  }[];
  services: { id: string; name: string }[];
  /** Raw service rows (for edit dropdowns — includes legacy ids). */
  serviceCatalog: { id: string; name: string; state?: string | null }[];
  customizedSupportedEmploymentEnabled: boolean;
  jobCoachingEnabled: boolean;
  serviceMilestones: {
    id: string;
    service_id: string;
    title: string;
    order_index: number;
  }[];
  counselors: {
    id: string;
    full_name: string;
    office_id: string | null;
    office_ids: string[];
  }[];
  esUsers: {
    id: string;
    email: string;
    full_name: string | null;
    display_name: string;
    office_ids: string[];
  }[];
  /** ES, Transition Specialists, supervisors, and vocational directors eligible for caseload assignment. */
  caseloadAssignees: {
    id: string;
    email: string;
    full_name: string | null;
    display_name: string;
    office_ids: string[];
    role: "es" | "transition_specialist" | "supervisor" | "vocational_director";
    is_active: boolean;
  }[];
  esStaff: {
    id: string;
    email: string;
    full_name: string | null;
    display_name: string;
    role: "es" | "transition_specialist";
    is_active: boolean;
    /** Soft-removed from Team lists; Super Admin can restore. */
    is_removed: boolean;
    office_ids: string[];
    client_count: number;
  }[];
  /** Transition Instructors — Pre-ETS only; no client caseload. */
  instructorStaff: {
    id: string;
    email: string;
    full_name: string | null;
    display_name: string;
    is_active: boolean;
    is_removed: boolean;
    office_ids: string[];
  }[];
  counselorStaff: {
    id: string;
    full_name: string;
    email: string | null;
    contact_email: string | null;
    user_id: string | null;
    has_login: boolean;
    is_active: boolean;
    office_id: string | null;
    office_ids: string[];
    client_count: number;
  }[];
  supervisorStaff: {
    id: string;
    email: string;
    full_name: string | null;
    display_name: string;
    is_active: boolean;
    office_ids: string[];
    es_count: number;
  }[];
  gvraSupervisorStaff: {
    id: string;
    email: string;
    full_name: string | null;
    display_name: string;
    is_active: boolean;
    office_ids: string[];
    counselor_count: number;
  }[];
  supervisors: { id: string; email: string; full_name: string | null; display_name: string }[];
  admins: {
    id: string;
    email: string;
    full_name: string | null;
    display_name: string;
    role:
      | "admin"
      | "super_admin"
      | "accountant"
      | "hr"
      | "hospitality_specialist"
      | "operations_specialist";
    is_active: boolean;
    is_protected: boolean;
    is_removed: boolean;
  }[];
  staffNameById: Record<string, string>;
  clients: {
    id: string;
    contact_email: string | null;
    office_id: string | null;
    es_user_ids: string[];
    full_name: string | null;
    user_id: string | null;
    current_service_id: string | null;
    service_name: string | null;
    current_stage_id: string | null;
    stage_title: string | null;
    counselor_id: string | null;
    counselor_name: string | null;
    archived_at: string | null;
    intake_status: string | null;
    open_intake: boolean;
    /** Staff/admin Legacy TSE badge (never Counselor View). */
    show_legacy_badge: boolean;
  }[];
  counselorOfficeLinks: { id: string; counselor_id: string; office_id: string }[];
  staffOfficeLinks: { id: string; user_id: string; office_id: string }[];
  supervisorEsLinks: { id: string; supervisor_user_id: string; es_user_id: string }[];
  esClientLinks: { id: string; es_user_id: string; client_id: string }[];
};

export type PortalWorkspaceConfig = {
  bootstrap: PortalBootstrap;
  canEditLogs: boolean;
  canDeleteContactLogs: boolean;
  canAssignAdmins: boolean;
  role: string;
};

export async function loadPortalWorkspaceConfig(
  minTier: PortalTier
): Promise<PortalWorkspaceConfig> {
  const { user, role, demoClientsOnly } = await requirePortalPage(minTier);
  const admin = createServiceRoleClient();
  let scope:
    | { supervisorUserId?: string; officeIds?: string[]; esUserIds?: string[] }
    | undefined;
  if (role === "supervisor" && !isAdminTierRole(role)) {
    const supervisorScope = await loadSupervisorScope(admin, user.id);
    scope = {
      supervisorUserId: supervisorScope.supervisorUserId,
      officeIds: supervisorScope.officeIds,
      esUserIds: supervisorScope.esUserIds,
    };
  }
  const bootstrap = await loadPortalBootstrap(admin, scope, {
    includeHiddenOffices: isSuperAdminRole(role),
    demoClientsOnly,
  });
  return {
    bootstrap,
    canEditLogs: isSuperAdminRole(role),
    canDeleteContactLogs:
      isAdminTierRole(role) || isSupervisorRole(role),
    canAssignAdmins: isSuperAdminRole(role),
    role,
  };
}

export async function loadPortalBootstrap(
  admin: ReturnType<typeof createServiceRoleClient>,
  scope?: { supervisorUserId?: string; officeIds?: string[]; esUserIds?: string[] },
  options?: { includeHiddenOffices?: boolean; demoClientsOnly?: boolean }
): Promise<PortalBootstrap> {
  const officesPromise = queryAllOffices(admin);
  const demoClientsOnly = options?.demoClientsOnly === true;

  const CLIENT_SELECT_FULL =
    "id, contact_email, office_id, user_id, profile_id, full_name, current_service_id, current_stage_id, counselor_id, archived_at, intake_status, referral_state, is_demo, job_start_date, referred_at, created_at";
  const CLIENT_SELECT_NO_FULL_NAME =
    "id, contact_email, office_id, user_id, profile_id, current_service_id, current_stage_id, counselor_id, archived_at, intake_status, referral_state, is_demo, job_start_date, referred_at, created_at";
  const CLIENT_SELECT_NO_ARCHIVED =
    "id, contact_email, office_id, user_id, profile_id, full_name, current_service_id, current_stage_id, counselor_id, intake_status, referral_state, is_demo, job_start_date, referred_at, created_at";

  type FetchAllOptions = NonNullable<
    Parameters<typeof fetchAllPostgrestRows>[3]
  >;
  type ClientQueryFilter = NonNullable<FetchAllOptions["applyFilters"]>;

  function withBootstrapClientFilters(applyFilters?: ClientQueryFilter): ClientQueryFilter {
    return (query) => {
      const narrowed = query
        .eq("is_demo", demoClientsOnly)
        .neq("intake_status", "discarded");
      return applyFilters ? applyFilters(narrowed) : narrowed;
    };
  }

  async function loadAllClientRows(
    applyFilters?: ClientQueryFilter
  ): Promise<Array<Record<string, unknown>>> {
    const filters = withBootstrapClientFilters(applyFilters);
    try {
      return await fetchAllPostgrestRows<Record<string, unknown>>(admin, "clients", CLIENT_SELECT_FULL, {
        order: { column: "full_name", ascending: true },
        applyFilters: filters,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("full_name")) {
        return fetchAllPostgrestRows(admin, "clients", CLIENT_SELECT_NO_FULL_NAME, {
          order: { column: "created_at", ascending: true },
          applyFilters: filters,
        });
      }
      if (msg.includes("archived_at")) {
        return fetchAllPostgrestRows(admin, "clients", CLIENT_SELECT_NO_ARCHIVED, {
          order: { column: "full_name", ascending: true },
          applyFilters: filters,
        });
      }
      if (msg.includes("referral_state")) {
        const withoutState = CLIENT_SELECT_FULL.replace(", referral_state", "");
        return fetchAllPostgrestRows(admin, "clients", withoutState, {
          order: { column: "full_name", ascending: true },
          applyFilters: filters,
        });
      }
      if (msg.includes("intake_status") || msg.includes("is_demo")) {
        return fetchAllPostgrestRows(admin, "clients", CLIENT_SELECT_FULL, {
          order: { column: "full_name", ascending: true },
          applyFilters,
        });
      }
      if (
        msg.includes("job_start_date") ||
        msg.includes("referred_at") ||
        msg.includes("created_at")
      ) {
        const withoutLegacyCols =
          "id, contact_email, office_id, user_id, profile_id, full_name, current_service_id, current_stage_id, counselor_id, archived_at, intake_status, referral_state, is_demo";
        return fetchAllPostgrestRows(admin, "clients", withoutLegacyCols, {
          order: { column: "full_name", ascending: true },
          applyFilters: filters,
        });
      }
      throw err;
    }
  }

  const scopedUserIds = scope?.supervisorUserId
    ? [
        ...new Set([
          scope.supervisorUserId,
          ...(scope.esUserIds ?? []),
        ]),
      ]
    : [];
  const preloadedEsClientLinksResult =
    scopedUserIds.length > 0
      ? await admin
          .from("es_client_assignments")
          .select("id, es_user_id, client_id")
          .in("es_user_id", scopedUserIds)
      : null;

  async function loadScopedClientRows(): Promise<
    Array<Record<string, unknown>>
  > {
    if (!scope?.supervisorUserId) return loadAllClientRows();
    const linkedClientIds = [
      ...new Set(
        (preloadedEsClientLinksResult?.data ?? []).map(
          (link) => link.client_id as string
        )
      ),
    ];
    const loads: Promise<Array<Record<string, unknown>>>[] = [];
    if ((scope.officeIds ?? []).length > 0) {
      loads.push(
        loadAllClientRows((query) =>
          query.in("office_id", scope.officeIds ?? [])
        )
      );
    }
    if (linkedClientIds.length > 0) {
      loads.push(
        loadAllClientRows((query) => query.in("id", linkedClientIds))
      );
    }
    if (loads.length === 0) return [];
    const rows = (await Promise.all(loads)).flat();
    return [...new Map(rows.map((row) => [String(row.id), row])).values()];
  }

  const [loadedOffices, loadedClients, serviceOfferings] = await Promise.all([
    officesPromise,
    loadScopedClientRows().catch(() =>
      fetchAllPostgrestRows(
        admin,
        "clients",
        "id, contact_email, office_id",
        { order: { column: "id", ascending: true } }
      )
    ),
    loadServiceOfferings(admin),
  ]);
  let officesRows: OfficeRecord[] = loadedOffices;
  let clientRowsLoaded: Array<Record<string, unknown>> = loadedClients;

  clientRowsLoaded = clientRowsLoaded.filter((row) => {
    const isDemo = (row as { is_demo?: boolean }).is_demo === true;
    return demoClientsOnly ? isDemo : !isDemo;
  });

  const clientsQuery = { data: clientRowsLoaded, error: null as { message: string } | null };

  type ServiceRowLoaded = { id: string; name: string; state?: string | null };
  async function loadServices(): Promise<ServiceRowLoaded[]> {
    const query = await admin
      .from("services")
      .select("id, name, state")
      .order("name");
    if (query.error?.message.includes("state")) {
      const fallback = await admin.from("services").select("id, name").order("name");
      return (fallback.data ?? []) as ServiceRowLoaded[];
    }
    return (query.data ?? []) as ServiceRowLoaded[];
  }

  type MilestoneRowLoaded = {
    id: string;
    title: string;
    service_id: string;
    order_index?: number;
  };
  async function loadMilestones(): Promise<MilestoneRowLoaded[]> {
    const query = await admin
      .from("service_milestones")
      .select("id, title, service_id, order_index")
      .order("order_index");
    if (query.error?.message.includes("order_index")) {
      const fallback = await admin
        .from("service_milestones")
        .select("id, title, service_id")
        .order("title");
      return (fallback.data ?? []) as MilestoneRowLoaded[];
    }
    return (query.data ?? []) as MilestoneRowLoaded[];
  }

  let counselorOfficeLinksQuery = admin
    .from("counselor_office_assignments")
    .select("id, counselor_id, office_id");
  let staffOfficeLinksQuery = admin
    .from("staff_office_assignments")
    .select("id, user_id, office_id");
  let supervisorEsLinksQuery = admin
    .from("supervisor_es_assignments")
    .select("id, supervisor_user_id, es_user_id");
  let esClientLinksQuery = admin
    .from("es_client_assignments")
    .select("id, es_user_id, client_id");
  let openIntakeTasksQuery = admin
    .from("hospitality_intake_tasks")
    .select("client_id")
    .eq("status", "open");
  if (scope?.supervisorUserId) {
    if ((scope.officeIds ?? []).length > 0) {
      counselorOfficeLinksQuery = counselorOfficeLinksQuery.in(
        "office_id",
        scope.officeIds ?? []
      );
    }
    staffOfficeLinksQuery = staffOfficeLinksQuery.in("user_id", scopedUserIds);
    supervisorEsLinksQuery = supervisorEsLinksQuery.eq(
      "supervisor_user_id",
      scope.supervisorUserId
    );
    const scopedClientIds = clientRowsLoaded.map((row) => String(row.id));
    const clientIdsForFilter =
      scopedClientIds.length > 0
        ? scopedClientIds
        : ["00000000-0000-0000-0000-000000000000"];
    // Include every co-assignee on clients already proven to be in scope.
    esClientLinksQuery = esClientLinksQuery.in(
      "client_id",
      clientIdsForFilter
    );
    openIntakeTasksQuery = openIntakeTasksQuery.in(
      "client_id",
      clientIdsForFilter
    );
  }

  const [
    loadedServices,
    loadedMilestones,
    { data: counselorOfficeLinks },
    { data: staffOfficeLinks },
    { data: supervisorEsLinks },
    { data: esClientLinks },
    { data: openIntakeTasks },
  ] = await Promise.all([
    loadServices(),
    loadMilestones(),
    counselorOfficeLinksQuery,
    staffOfficeLinksQuery,
    supervisorEsLinksQuery,
    esClientLinksQuery,
    openIntakeTasksQuery,
  ]);
  let servicesRaw = loadedServices;
  const milestones = loadedMilestones;

  const openIntakeClientIds = new Set(
    (openIntakeTasks ?? []).map((t) => t.client_id as string)
  );

  type CounselorRow = {
    id: string;
    full_name: string;
    office_id: string | null;
    user_id?: string | null;
    contact_email?: string | null;
  };
  type ProfileRow = {
    id: string;
    role: string;
    full_name: string | null;
    first_name?: string | null;
    last_name?: string | null;
    is_active?: boolean | null;
    staff_removed_at?: string | null;
  };

  async function loadCounselors(): Promise<CounselorRow[]> {
    const query = await admin
      .from("counselors")
      .select("id, full_name, office_id, user_id, contact_email")
      .order("full_name");
    if (query.error?.message.includes("contact_email")) {
      const withoutEmail = await admin
        .from("counselors")
        .select("id, full_name, office_id, user_id")
        .order("full_name");
      if (!withoutEmail.error) {
        return (withoutEmail.data ?? []) as CounselorRow[];
      }
      if (!withoutEmail.error.message.includes("user_id")) {
        throw new Error(withoutEmail.error.message);
      }
    }
    if (
      query.error?.message.includes("user_id") ||
      query.error?.message.includes("contact_email")
    ) {
      const fallback = await admin
        .from("counselors")
        .select("id, full_name, office_id")
        .order("full_name");
      if (fallback.error) throw new Error(fallback.error.message);
      return (fallback.data ?? []) as CounselorRow[];
    }
    if (query.error) throw new Error(query.error.message);
    return (query.data ?? []) as CounselorRow[];
  }

  async function loadProfiles(): Promise<ProfileRow[]> {
    const selects = [
      "id, role, full_name, first_name, last_name, is_active, staff_removed_at",
      "id, role, full_name, first_name, last_name, is_active",
      "id, role, full_name, is_active",
    ];
    let lastError: Error | null = null;
    for (const select of selects) {
      try {
        return await fetchAllPostgrestRows<ProfileRow>(admin, "profiles", select, {
          order: { column: "id", ascending: true },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes("staff_removed_at") ||
          msg.includes("first_name") ||
          msg.includes("column")
        ) {
          lastError = err instanceof Error ? err : new Error(msg);
          continue;
        }
        throw err;
      }
    }
    throw lastError ?? new Error("Failed to load profiles");
  }

  async function loadAuthUsers(): Promise<
    Array<{ id: string; email?: string; user_metadata?: Record<string, unknown> }>
  > {
    const users: Array<{ id: string; email?: string; user_metadata?: Record<string, unknown> }> =
      [];
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw new Error(error.message);
      const batch = data.users ?? [];
      users.push(...batch);
      if (batch.length < 1000) break;
    }
    return users;
  }

  const [loadedCounselors, profiles, authUsers, { data: protectedRows }] =
    await Promise.all([
      loadCounselors(),
      loadProfiles(),
      loadAuthUsers(),
      admin.from("system_protected_profiles").select("profile_id"),
    ]);
  let counselors = loadedCounselors;
  const emailById = new Map(authUsers.map((u) => [u.id, u.email ?? ""]));
  const authMetaById = new Map(authUsers.map((u) => [u.id, u.user_metadata ?? {}]));

  const protectedIds = new Set((protectedRows ?? []).map((r) => r.profile_id as string));

  const profileById = new Map((profiles ?? []).map((p) => [p.id as string, p as ProfileRow]));

  function staffNameFor(userId: string): string {
    const profile = profileById.get(userId);
    return resolveStaffDisplayName(
      userId,
      profile,
      emailById.get(userId) ?? "",
      authMetaById.get(userId)
    );
  }

  const coLinks = counselorOfficeLinks ?? [];
  const counselorOfficeIds = new Map<string, Set<string>>();
  for (const c of counselors ?? []) {
    const set = new Set<string>();
    if (c.office_id) set.add(c.office_id as string);
    for (const link of coLinks) {
      if (link.counselor_id === c.id) set.add(link.office_id as string);
    }
    counselorOfficeIds.set(c.id as string, set);
  }

  const staffOfficeByUser = new Map<string, string[]>();
  for (const link of staffOfficeLinks ?? []) {
    const uid = link.user_id as string;
    const list = staffOfficeByUser.get(uid) ?? [];
    list.push(link.office_id as string);
    staffOfficeByUser.set(uid, list);
  }

  const activeProfiles = (profiles ?? []).filter((p) => p.is_active !== false);

  let esProfiles = activeProfiles.filter(
    (p) => p.role === "es" || p.role === "transition_specialist"
  );
  const allEsProfiles = (profiles ?? []).filter(
    (p) => p.role === "es" || p.role === "transition_specialist"
  );
  const allSupervisorProfiles = (profiles ?? []).filter((p) => p.role === "supervisor");
  let clientRows = clientsQuery.data ?? [];
  const retiredMarket = retiredMarketContextFromOffices(officesRows);
  const servicesByIdForRetired = new Map(
    servicesRaw.map((s) => [s.id, { state: s.state ?? null, name: s.name }])
  );
  clientRows = filterSunsetClients(
    clientRows as Array<{
      office_id?: string | null;
      referral_state?: string | null;
      current_service_id?: string | null;
    }>,
    retiredMarket,
    servicesByIdForRetired
  ) as typeof clientRows;

  if (scope?.supervisorUserId) {
    const officeSet = new Set(scope.officeIds ?? []);
    const esSet = new Set(scope.esUserIds ?? []);
    esSet.add(scope.supervisorUserId);
    esProfiles = esProfiles.filter(
      (p) => esSet.has(p.id as string) || (staffOfficeByUser.get(p.id as string) ?? []).some((o) => officeSet.has(o))
    );
    clientRows = clientRows.filter((c) => {
      const intake = (c as { intake_status?: string | null }).intake_status;
      if (intake && intake !== "active") return false;
      if (c.office_id && officeSet.has(c.office_id as string)) return true;
      return (esClientLinks ?? []).some(
        (l) =>
          l.client_id === c.id &&
          (l.es_user_id === scope.supervisorUserId ||
            esSet.has(l.es_user_id as string) ||
            esProfiles.some((e) => e.id === l.es_user_id))
      );
    });
  }

  const esClientByClient = new Map<string, string[]>();
  const esClientCountByUser = new Map<string, number>();
  const esCountBySupervisor = new Map<string, number>();
  for (const link of esClientLinks ?? []) {
    const cid = link.client_id as string;
    const esId = link.es_user_id as string;
    const list = esClientByClient.get(cid) ?? [];
    list.push(esId);
    esClientByClient.set(cid, list);
    esClientCountByUser.set(esId, (esClientCountByUser.get(esId) ?? 0) + 1);
  }
  for (const link of supervisorEsLinks ?? []) {
    const supId = link.supervisor_user_id as string;
    esCountBySupervisor.set(supId, (esCountBySupervisor.get(supId) ?? 0) + 1);
  }

  function clientsForCounselor(counselorId: string, loginId: string | null): number {
    let count = 0;
    for (const row of clientRows) {
      const ref = row.counselor_id as string | null;
      if (!ref) continue;
      if (ref === counselorId || (loginId && ref === loginId)) count++;
    }
    return count;
  }

  const profileNameById = new Map(
    (profiles ?? []).map((p) => [p.id as string, p.full_name as string | null])
  );
  const serviceNameById = new Map(
    servicesRaw.map((s) => [
      s.id,
      serviceDisplayName({ id: s.id, name: s.name, state: s.state ?? null }),
    ])
  );
  const serviceCatalogNameById = new Map(servicesRaw.map((s) => [s.id, s.name]));

  const tseClientIds = clientRows
    .filter((c) => {
      const sid = c.current_service_id as string | null;
      const catalog = sid ? serviceCatalogNameById.get(sid) ?? null : null;
      return isTraditionalSupportedEmploymentServiceName(catalog);
    })
    .map((c) => c.id as string);
  const authByClient = new Map<
    string,
    Array<{ startDate: string | null; createdAt: string | null; endDate: string | null }>
  >();
  if (tseClientIds.length > 0) {
    const { data: authRows } = await admin
      .from("client_authorizations")
      .select("client_id, start_date, created_at, end_date")
      .in("client_id", tseClientIds);
    for (const row of authRows ?? []) {
      const cid = row.client_id as string;
      const list = authByClient.get(cid) ?? [];
      list.push({
        startDate: (row.start_date as string | null) ?? null,
        createdAt: (row.created_at as string | null) ?? null,
        endDate: (row.end_date as string | null) ?? null,
      });
      authByClient.set(cid, list);
    }
  }
  const stageTitleById = new Map(
    (milestones ?? []).map((m) => [m.id as string, m.title as string])
  );
  const counselorNameById = new Map(
    (counselors ?? []).map((c) => [c.id as string, c.full_name as string])
  );

  const staffNameById: Record<string, string> = {};
  for (const p of profiles ?? []) {
    staffNameById[p.id as string] = staffNameFor(p.id as string);
  }
  for (const link of esClientLinks ?? []) {
    const esId = link.es_user_id as string;
    if (!staffNameById[esId]) {
      staffNameById[esId] = staffNameFor(esId);
    }
  }

  let counselorOfficeLinksOut = (counselorOfficeLinks ?? []) as PortalBootstrap["counselorOfficeLinks"];
  let staffOfficeLinksOut = (staffOfficeLinks ?? []) as PortalBootstrap["staffOfficeLinks"];
  let supervisorEsLinksOut = (supervisorEsLinks ?? []) as PortalBootstrap["supervisorEsLinks"];
  let esClientLinksOut = (esClientLinks ?? []) as PortalBootstrap["esClientLinks"];

  if (scope?.supervisorUserId) {
    const officeSet = new Set(scope.officeIds ?? []);
    for (const c of clientRows) {
      if (c.office_id) officeSet.add(c.office_id as string);
    }
    officesRows = officesRows.filter((o) => officeSet.has(o.id));

    const esSet = new Set(scope.esUserIds ?? []);
    esSet.add(scope.supervisorUserId);
    for (const p of esProfiles) esSet.add(p.id as string);

    supervisorEsLinksOut = supervisorEsLinksOut.filter(
      (l) => l.supervisor_user_id === scope.supervisorUserId
    );
    esClientLinksOut = esClientLinksOut.filter((l) => esSet.has(l.es_user_id));
    staffOfficeLinksOut = staffOfficeLinksOut.filter((l) => esSet.has(l.user_id));
    counselorOfficeLinksOut = counselorOfficeLinksOut.filter((l) =>
      officeSet.has(l.office_id)
    );
  }

  const scopedEsIds = scope?.supervisorUserId
    ? new Set([
        ...esProfiles.map((p) => p.id as string),
        ...(scope.esUserIds ?? []),
      ])
    : null;

  const sunset = sunsetKeepIdsFromLoadedData({
    offices: officesRows,
    clients: (clientsQuery.data ?? []).map((row) => ({
      office_id: (row.office_id as string | null) ?? null,
      counselor_id: (row.counselor_id as string | null) ?? null,
      current_service_id: (row.current_service_id as string | null) ?? null,
      archived_at: (row as { archived_at?: string | null }).archived_at ?? null,
    })),
    counselors: counselors.map((c) => ({
      id: c.id as string,
      office_id: (c.office_id as string | null) ?? null,
    })),
    counselorOfficeLinks: (counselorOfficeLinks ?? []).map((l) => ({
      counselor_id: l.counselor_id as string,
      office_id: l.office_id as string,
    })),
  });

  const referencedOfficeIds = collectReferencedOfficeIds(
    clientRows
      .filter((client) => !(client as { archived_at?: string | null }).archived_at)
      .map((client) => client.office_id as string | null)
  );
  officesRows = filterOfficesForPicker(officesRows, {
    includeHidden: options?.includeHiddenOffices ?? false,
    alwaysIncludeIds: referencedOfficeIds,
    sunsetKeepOfficeIds: sunset.keepOfficeIds,
  });
  const visibleOfficeIds = new Set(officesRows.map((o) => o.id));
  counselorOfficeLinksOut = counselorOfficeLinksOut.filter((l) => visibleOfficeIds.has(l.office_id));
  staffOfficeLinksOut = staffOfficeLinksOut.filter((l) => visibleOfficeIds.has(l.office_id));
  staffOfficeByUser.clear();
  for (const link of staffOfficeLinksOut) {
    const uid = link.user_id as string;
    const list = staffOfficeByUser.get(uid) ?? [];
    list.push(link.office_id as string);
    staffOfficeByUser.set(uid, list);
  }
  servicesRaw = filterSunsetServices(servicesRaw, sunset.keepServiceIds);
  counselors = filterSunsetCounselors(
    counselors.map((c) => ({
      ...c,
      office_ids: [...(counselorOfficeIds.get(c.id as string) ?? [])],
    })),
    sunset
  );

  return {
    offices: officesRows.map((o) => ({
      id: o.id,
      name: o.name,
      city: o.city ?? null,
      state: o.state ?? null,
      is_hidden: o.is_hidden === true,
    })),
    services: dedupeServicesForSelect(
      servicesRaw,
      toServiceSelectOptions(serviceOfferings)
    ),
    serviceCatalog: servicesRaw.map((s) => ({
      id: s.id,
      name: s.name,
      state: s.state ?? null,
    })),
    customizedSupportedEmploymentEnabled:
      serviceOfferings.customizedSupportedEmploymentEnabled,
    jobCoachingEnabled: serviceOfferings.jobCoachingEnabled,
    serviceMilestones: milestones
      .filter((m) => servicesRaw.some((s) => s.id === m.service_id))
      .map((m) => ({
      id: m.id,
      service_id: m.service_id,
      title: m.title,
      order_index: m.order_index ?? 0,
    })),
    counselors: (counselors ?? [])
      .map((c) => ({
      id: c.id as string,
      full_name: c.full_name as string,
      office_id:
        (c.office_id as string | null) && visibleOfficeIds.has(c.office_id as string)
          ? (c.office_id as string)
          : null,
      office_ids: [...(counselorOfficeIds.get(c.id as string) ?? [])].filter((id) =>
        visibleOfficeIds.has(id)
      ),
    }))
      .sort((a, b) =>
        (a.full_name ?? "").localeCompare(b.full_name ?? "", undefined, { sensitivity: "base" })
      ),
    esUsers: (() => {
      let sourceProfiles = allEsProfiles;
      if (scope?.supervisorUserId) {
        const officeSet = new Set(scope.officeIds ?? []);
        const esSet = new Set(scope.esUserIds ?? []);
        esSet.add(scope.supervisorUserId);
        sourceProfiles = allEsProfiles.filter(
          (p) =>
            esSet.has(p.id as string) ||
            (staffOfficeByUser.get(p.id as string) ?? []).some((o) => officeSet.has(o))
        );
      }

      const mapped = sourceProfiles
        .filter((p) => p.is_active !== false)
        .map((p) => {
          const id = p.id as string;
          const email = emailById.get(id) ?? "";
          const profile = profileById.get(id);
          return {
            id,
            email,
            full_name: profile?.full_name ?? null,
            display_name: staffNameFor(id),
            office_ids: staffOfficeByUser.get(id) ?? [],
          };
        })
        .sort((a, b) =>
          a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
        );

      if (scope?.supervisorUserId) {
        const supId = scope.supervisorUserId;
        if (!mapped.some((e) => e.id === supId)) {
          const profile = profileById.get(supId);
          if (profile?.is_active !== false) {
            mapped.unshift({
              id: supId,
              email: emailById.get(supId) ?? "",
              full_name: profile?.full_name ?? null,
              display_name: `${staffNameFor(supId)} (you)`,
              office_ids: staffOfficeByUser.get(supId) ?? [],
            });
          }
        }
      }

      return mapped;
    })(),
    caseloadAssignees: (() => {
      let assigneeProfiles = (profiles ?? []).filter(
        (p) =>
          (p.role === "es" ||
            p.role === "transition_specialist" ||
            p.role === "supervisor" ||
            p.role === "vocational_director") &&
          p.is_active !== false
      );

      if (scope?.supervisorUserId) {
        const officeSet = new Set(scope.officeIds ?? []);
        const esSet = new Set(scope.esUserIds ?? []);
        esSet.add(scope.supervisorUserId);
        assigneeProfiles = assigneeProfiles.filter((p) => {
          const id = p.id as string;
          if (id === scope.supervisorUserId) return true;
          if (p.role === "vocational_director") return true;
          if (p.role === "supervisor") return false;
          return (
            esSet.has(id) ||
            (staffOfficeByUser.get(id) ?? []).some((officeId) => officeSet.has(officeId))
          );
        });
      }

      const mapped = assigneeProfiles
        .map((p) => {
          const id = p.id as string;
          const profile = profileById.get(id);
          const role = p.role as
            | "es"
            | "transition_specialist"
            | "supervisor"
            | "vocational_director";
          const name = staffNameFor(id);
          const display_name =
            role === "supervisor"
              ? `${name} (Regional Supervisor)`
              : role === "transition_specialist"
                ? `${name} (Transition Specialist)`
                : role === "vocational_director"
                  ? `${name} (Director of Development & Vocational Services)`
                  : name;
          return {
            id,
            email: emailById.get(id) ?? "",
            full_name: profile?.full_name ?? null,
            display_name,
            office_ids: staffOfficeByUser.get(id) ?? [],
            role,
            is_active: true,
          };
        })
        .sort((a, b) =>
          a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
        );

      if (scope?.supervisorUserId) {
        const supId = scope.supervisorUserId;
        if (!mapped.some((e) => e.id === supId)) {
          const profile = profileById.get(supId);
          if (profile?.is_active !== false) {
            const name = staffNameFor(supId);
            mapped.unshift({
              id: supId,
              email: emailById.get(supId) ?? "",
              full_name: profile?.full_name ?? null,
              display_name: `${name} (you)`,
              office_ids: staffOfficeByUser.get(supId) ?? [],
              role: "supervisor",
              is_active: true,
            });
          }
        }
      }

      return mapped;
    })(),
    esStaff: (scopedEsIds
      ? allEsProfiles.filter((p) => scopedEsIds.has(p.id as string))
      : allEsProfiles
    )
      .map((p) => {
        const id = p.id as string;
        const email = emailById.get(id) ?? "";
        const profile = profileById.get(id);
        const role =
          p.role === "transition_specialist" ? ("transition_specialist" as const) : ("es" as const);
        return {
          id,
          email,
          full_name: profile?.full_name ?? null,
          display_name: staffNameFor(id),
          role,
          is_active: profile?.is_active !== false,
          is_removed: Boolean(profile?.staff_removed_at),
          office_ids: staffOfficeByUser.get(id) ?? [],
          client_count: esClientCountByUser.get(id) ?? 0,
        };
      })
      .sort((a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
      ),
    instructorStaff: (profiles ?? [])
      .filter((p) => p.role === "instructor")
      .map((p) => {
        const id = p.id as string;
        const profile = profileById.get(id);
        return {
          id,
          email: emailById.get(id) ?? "",
          full_name: profile?.full_name ?? null,
          display_name: staffNameFor(id),
          is_active: profile?.is_active !== false,
          is_removed: Boolean(profile?.staff_removed_at),
          office_ids: staffOfficeByUser.get(id) ?? [],
        };
      })
      .sort((a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
      ),
    counselorStaff: (counselors ?? [])
      .map((c) => {
        const id = c.id as string;
        const loginId = (c as { user_id?: string | null }).user_id ?? null;
        const profile = loginId ? profileById.get(loginId) : undefined;
        return {
          id,
          full_name: c.full_name as string,
          email: loginId ? (emailById.get(loginId) ?? null) : null,
          contact_email: ((c as { contact_email?: string | null }).contact_email ?? null) as
            | string
            | null,
          user_id: loginId,
          has_login: Boolean(loginId),
          is_active: loginId ? profile?.is_active !== false : true,
          office_id: (c.office_id as string | null) ?? null,
          office_ids: [...(counselorOfficeIds.get(id) ?? [])],
          client_count: clientsForCounselor(id, loginId),
        };
      })
      .sort((a, b) =>
        a.full_name.localeCompare(b.full_name, undefined, { sensitivity: "base" })
      ),
    supervisorStaff: allSupervisorProfiles
      .map((p) => {
        const id = p.id as string;
        const profile = profileById.get(id);
        return {
          id,
          email: emailById.get(id) ?? "",
          full_name: profile?.full_name ?? null,
          display_name: staffNameFor(id),
          is_active: profile?.is_active !== false,
          office_ids: staffOfficeByUser.get(id) ?? [],
          es_count: esCountBySupervisor.get(id) ?? 0,
        };
      })
      .sort((a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
      ),
    gvraSupervisorStaff: (profiles ?? [])
      .filter((p) => p.role === "gvra_supervisor")
      .map((p) => {
        const id = p.id as string;
        const profile = profileById.get(id);
        const officeIds = staffOfficeByUser.get(id) ?? [];
        const counselorIds = new Set<string>();
        for (const officeId of officeIds) {
          for (const c of counselors ?? []) {
            const cOffices = counselorOfficeIds.get(c.id as string) ?? new Set<string>();
            if (cOffices.has(officeId)) {
              counselorIds.add(c.id as string);
            }
          }
        }
        return {
          id,
          email: emailById.get(id) ?? "",
          full_name: profile?.full_name ?? null,
          display_name: staffNameFor(id),
          is_active: profile?.is_active !== false,
          office_ids: officeIds,
          counselor_count: counselorIds.size,
        };
      })
      .sort((a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
      ),
    supervisors: activeProfiles
      .filter((p) =>
        ["supervisor", "admin", "super_admin"].includes(String(p.role ?? ""))
      )
      .map((p) => {
        const id = p.id as string;
        const role = String(p.role ?? "");
        const suffix =
          role === "supervisor"
            ? ""
            : role === "super_admin"
              ? " (Super Admin)"
              : " (Admin)";
        return {
          id,
          email: emailById.get(id) ?? "",
          full_name: profileById.get(id)?.full_name ?? null,
          display_name: `${staffNameFor(id)}${suffix}`,
        };
      })
      .sort((a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
      ),
    admins: (profiles ?? [])
      .filter((p) =>
        [
          "admin",
          "super_admin",
          "operations_specialist",
          "accountant",
          "hr",
          "hospitality_specialist",
        ].includes(
          String(p.role ?? "")
        )
      )
      .map((p) => {
        const id = p.id as string;
        const profile = profileById.get(id);
        return {
          id,
          email: emailById.get(id) ?? "",
          full_name: profile?.full_name ?? null,
          display_name: staffNameFor(id),
          role: p.role as
            | "admin"
            | "super_admin"
            | "operations_specialist"
            | "accountant"
            | "hr"
            | "hospitality_specialist",
          is_active: profile?.is_active !== false,
          is_protected: protectedIds.has(id),
          is_removed: Boolean(profile?.staff_removed_at),
        };
      })
      .sort((a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
      ),
    staffNameById,
    clients: clientRows
      .map((c) => {
      const userId =
        (c.user_id as string | null) ?? (c as { profile_id?: string | null }).profile_id ?? null;
      const counselorId = c.counselor_id as string | null;
      const serviceId = c.current_service_id as string | null;
      const stageId = c.current_stage_id as string | null;
      const catalogName = serviceId ? serviceCatalogNameById.get(serviceId) ?? null : null;
      const showLegacyBadge = showLegacyTraditionalSeBadge({
        serviceName: catalogName,
        jobStartDate: (c as { job_start_date?: string | null }).job_start_date ?? null,
        referredAt: (c as { referred_at?: string | null }).referred_at ?? null,
        clientCreatedAt: (c as { created_at?: string | null }).created_at ?? null,
        authorizations: authByClient.get(c.id as string) ?? [],
      });
      return {
        id: c.id as string,
        contact_email: c.contact_email as string | null,
        office_id: c.office_id as string | null,
        es_user_ids: esClientByClient.get(c.id as string) ?? [],
        full_name:
          (c as { full_name?: string | null }).full_name ??
          (userId ? (profileNameById.get(userId) ?? null) : null),
        user_id: userId,
        current_service_id: serviceId,
        service_name: serviceId ? (serviceNameById.get(serviceId) ?? null) : null,
        current_stage_id: stageId,
        stage_title: stageId ? (stageTitleById.get(stageId) ?? null) : null,
        counselor_id: counselorId,
        counselor_name: counselorId ? (counselorNameById.get(counselorId) ?? null) : null,
        archived_at: (c as { archived_at?: string | null }).archived_at ?? null,
        intake_status: (c as { intake_status?: string | null }).intake_status ?? null,
        open_intake: openIntakeClientIds.has(c.id as string),
        show_legacy_badge: showLegacyBadge,
      };
    })
      .sort((a, b) => {
        const legacyCmp = compareCaseloadLegacyPriority(
          a.show_legacy_badge,
          b.show_legacy_badge
        );
        if (legacyCmp !== 0) return legacyCmp;
        return clientDisplayName(a).localeCompare(clientDisplayName(b), undefined, {
          sensitivity: "base",
        });
      }),
    counselorOfficeLinks: counselorOfficeLinksOut,
    staffOfficeLinks: staffOfficeLinksOut,
    supervisorEsLinks: supervisorEsLinksOut,
    esClientLinks: esClientLinksOut,
  };
}

function inDateRange(iso: string, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  const day = iso.slice(0, 10);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

type ActivityLogQueryFilters = {
  esUserId?: string;
  clientId?: string;
  officeId?: string;
};

function matchesClientOfficeFilters(
  filters: ActivityLogQueryFilters,
  clientId: string,
  officeId: string | null | undefined,
  aliasToCanonical?: Map<string, string>
): boolean {
  if (filters.clientId) {
    const filterCanonical = aliasToCanonical?.get(filters.clientId) ?? filters.clientId;
    const rowCanonical = aliasToCanonical?.get(clientId) ?? clientId;
    if (rowCanonical !== filterCanonical) return false;
  }
  if (filters.officeId && officeId !== filters.officeId) return false;
  return true;
}

export async function loadActivityLogs(
  admin: ReturnType<typeof createServiceRoleClient>,
  filters: {
    esUserId?: string;
    clientId?: string;
    officeId?: string;
    dateFrom?: string;
    dateTo?: string;
    limit?: number;
  },
  scope?: { officeIds?: string[]; esUserIds?: string[] }
): Promise<ActivityLogRow[]> {
  const limit = filters.limit ?? 500;

  let clientsQuery = await admin
    .from("clients")
    .select("id, contact_email, office_id, user_id, profile_id, full_name");
  if (clientsQuery.error) {
    clientsQuery = await admin
      .from("clients")
      .select("id, contact_email, office_id, user_id, profile_id");
    if (clientsQuery.error) {
      clientsQuery = await admin.from("clients").select("id, contact_email, office_id");
    }
  }

  const [{ data: esLinks }, contacts, { data: apps }, { data: stages }, { data: meetings }] =
    await Promise.all([
      admin.from("es_client_assignments").select("client_id, es_user_id"),
      fetchContactLogsWithSchemaFallback(async (cols) => {
        const result = await admin
          .from("contact_logs")
          .select(cols)
          .order("created_at", { ascending: false })
          .limit(limit);
        return {
          data: (result.data as Record<string, unknown>[] | null) ?? null,
          error: result.error,
        };
      }).catch((err) => {
        console.error("[portal-data] contact_logs load failed:", err);
        return [] as Record<string, unknown>[];
      }),
      admin
        .from("applications")
        .select("id, client_id, created_at, status, company_name, notes")
        .order("created_at", { ascending: false })
        .limit(limit),
      admin
        .from("client_stage_events")
        .select("id, client_id, created_at, service_milestones(title)")
        .order("created_at", { ascending: false })
        .limit(limit),
      admin
        .from("client_meeting_requests")
        .select("id, client_id, created_at, starts_at, location, status")
        .order("created_at", { ascending: false })
        .limit(limit),
    ]);

  const clientRows = clientsQuery.data ?? [];
  const authIds = [
    ...new Set(
      clientRows
        .flatMap((c) => [
          (c as { user_id?: string | null }).user_id,
          (c as { profile_id?: string | null }).profile_id,
        ])
        .filter((v): v is string => typeof v === "string" && v.length > 0)
    ),
  ];

  const { data: clientProfiles } =
    authIds.length > 0
      ? await admin.from("profiles").select("id, full_name").in("id", authIds)
      : { data: [] as { id: string; full_name: string | null }[] };

  const profileNameById = new Map(
    (clientProfiles ?? []).map((p) => [p.id as string, p.full_name as string | null])
  );

  const clientMap = new Map<
    string,
    { email: string | null; office_id: string | null; name: string; canonicalId: string }
  >();
  const aliasToCanonical = new Map<string, string>();

  for (const c of clientRows) {
    const id = c.id as string;
    const userId =
      ((c as { user_id?: string | null }).user_id ??
        (c as { profile_id?: string | null }).profile_id) ??
      null;
    const label = clientDisplayName({
      full_name:
        (userId ? (profileNameById.get(userId) ?? null) : null) ??
        (c as { full_name?: string | null }).full_name ??
        null,
      contact_email: c.contact_email as string | null,
      id,
    });
    const entry = {
      email: c.contact_email as string | null,
      office_id: c.office_id as string | null,
      name: label,
      canonicalId: id,
    };
    for (const fk of buildClientActivityFkIds(c)) {
      clientMap.set(fk, entry);
      aliasToCanonical.set(fk, id);
    }
  }

  const esByClient = new Map<string, string[]>();
  for (const link of esLinks ?? []) {
    const cid = link.client_id as string;
    const canonicalId = aliasToCanonical.get(cid) ?? cid;
    const list = esByClient.get(canonicalId) ?? [];
    list.push(link.es_user_id as string);
    esByClient.set(canonicalId, list);
  }

  function inScope(rawClientId: string, opts?: { esCaseload?: boolean }): boolean {
    const clientId = aliasToCanonical.get(rawClientId) ?? rawClientId;
    const client = clientMap.get(rawClientId) ?? clientMap.get(clientId);
    if (!client) return false;

    if (
      !matchesClientOfficeFilters(filters, clientId, client.office_id, aliasToCanonical)
    ) {
      return false;
    }

    const esIds = esByClient.get(clientId) ?? [];
    if (opts?.esCaseload !== false && filters.esUserId && !esIds.includes(filters.esUserId)) {
      return false;
    }

    if (scope?.officeIds?.length) {
      const officeOk =
        client.office_id && scope.officeIds.includes(client.office_id);
      const esOk = esIds.some((id) => scope.esUserIds?.includes(id));
      if (!officeOk && !esOk) return false;
    }

    return true;
  }

  const rows: ActivityLogRow[] = [];

  for (const log of contacts) {
    const clientId = log.client_id as string;
    if (!inScope(clientId, { esCaseload: false })) continue;
    if (filters.esUserId) {
      const loggedBy = (log.logged_by as string | null | undefined) ?? null;
      if (loggedBy !== filters.esUserId) continue;
    }
    const createdAt = log.created_at as string;
    if (!inDateRange(createdAt, filters.dateFrom, filters.dateTo)) continue;
    const client = clientMap.get(clientId);
    const outcome = contactLogDisplayText({
      public_outcome: log.public_outcome as string | null | undefined,
      notes: null,
      outcome: log.outcome as string | null | undefined,
    });
    const notes = ((log.notes as string | null) ?? "").trim();
    rows.push({
      id: log.id as string,
      kind: "contact",
      created_at: log.created_at as string,
      client_id: aliasToCanonical.get(clientId) ?? clientId,
      client_name: client?.name ?? null,
      client_email: client?.email ?? null,
      es_user_ids: esByClient.get(aliasToCanonical.get(clientId) ?? clientId) ?? [],
      office_id: client?.office_id ?? null,
      summary: outcome || "Contact log",
      detail: notes ? `Notes: ${notes}` : null,
    });
  }

  for (const app of apps ?? []) {
    const clientId = app.client_id as string;
    if (!inScope(clientId)) continue;
    const createdAt = app.created_at as string;
    if (!inDateRange(createdAt, filters.dateFrom, filters.dateTo)) continue;
    const client = clientMap.get(clientId);
    rows.push({
      id: app.id as string,
      kind: "application",
      created_at: app.created_at as string,
      client_id: aliasToCanonical.get(clientId) ?? clientId,
      client_name: client?.name ?? null,
      client_email: client?.email ?? null,
      es_user_ids: esByClient.get(aliasToCanonical.get(clientId) ?? clientId) ?? [],
      office_id: client?.office_id ?? null,
      summary: `${app.company_name ?? "Application"} · ${app.status ?? ""}`,
      detail: ((app.notes as string | null) ?? "").trim()
        ? `Notes: ${((app.notes as string | null) ?? "").trim()}`
        : null,
    });
  }

  for (const ev of stages ?? []) {
    const clientId = ev.client_id as string;
    if (!inScope(clientId)) continue;
    const createdAt = ev.created_at as string;
    if (!inDateRange(createdAt, filters.dateFrom, filters.dateTo)) continue;
    const client = clientMap.get(clientId);
    const embed = ev.service_milestones as { title?: string } | { title?: string }[] | null;
    const title = Array.isArray(embed) ? embed[0]?.title : embed?.title;
    rows.push({
      id: ev.id as string,
      kind: "stage",
      created_at: ev.created_at as string,
      client_id: aliasToCanonical.get(clientId) ?? clientId,
      client_name: client?.name ?? null,
      client_email: client?.email ?? null,
      es_user_ids: esByClient.get(aliasToCanonical.get(clientId) ?? clientId) ?? [],
      office_id: client?.office_id ?? null,
      summary: `Stage · ${title ?? "Milestone"}`,
      detail: null,
    });
  }

  for (const mtg of meetings ?? []) {
    const clientId = mtg.client_id as string;
    if (!inScope(clientId)) continue;
    const createdAt = mtg.created_at as string;
    if (!inDateRange(createdAt, filters.dateFrom, filters.dateTo)) continue;
    const client = clientMap.get(clientId);
    const startsAt = mtg.starts_at as string | null;
    const when = startsAt ? new Date(startsAt).toLocaleString("en-US") : "";
    rows.push({
      id: mtg.id as string,
      kind: "meeting",
      created_at: createdAt,
      client_id: aliasToCanonical.get(clientId) ?? clientId,
      client_name: client?.name ?? null,
      client_email: client?.email ?? null,
      es_user_ids: esByClient.get(aliasToCanonical.get(clientId) ?? clientId) ?? [],
      office_id: client?.office_id ?? null,
      summary: `Meeting ${mtg.status ?? "pending"}${when ? ` · ${when}` : ""}`,
      detail: ((mtg.location as string | null) ?? "").trim()
        ? `Location: ${((mtg.location as string | null) ?? "").trim()}`
        : null,
    });
  }

  rows.sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  return rows.slice(0, limit);
}

const CHANGE_KIND_LABELS: Record<string, string> = {
  created: "Contact log created",
  corrected: "Contact log corrected",
  admin_edited: "Contact log edited (admin)",
  deleted: "Contact log deleted",
};

/** Change log entries for Audit Activity (contact log create/edit/delete). */
export async function loadContactLogChangeRows(
  admin: ReturnType<typeof createServiceRoleClient>,
  filters: ActivityLogQueryFilters,
  scope: { officeIds?: string[]; esUserIds?: string[] } | undefined,
  limit = 500
): Promise<ActivityLogRow[]> {
  const { data: events, error } = await admin
    .from("contact_log_events")
    .select(
      "id, contact_log_id, client_id, actor_user_id, event_kind, before_public_outcome, after_public_outcome, before_notes, after_notes, metadata, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (error.message.includes("contact_log_events")) {
      return [];
    }
    throw new Error(error.message);
  }

  if (!events?.length) {
    return [];
  }

  const clientIds = [...new Set(events.map((e) => e.client_id as string))];
  const actorIds = [
    ...new Set(
      events
        .map((e) => e.actor_user_id as string | null)
        .filter((id): id is string => typeof id === "string")
    ),
  ];

  const [{ data: clients }, actorNames] = await Promise.all([
    admin.from("clients").select("id, contact_email, office_id, full_name").in("id", clientIds),
    loadStaffNameById(admin, actorIds, "Staff"),
  ]);

  const clientById = new Map(
    (clients ?? []).map((c) => [
      c.id as string,
      {
        email: c.contact_email as string | null,
        office_id: c.office_id as string | null,
        name: clientDisplayName({
          full_name: (c as { full_name?: string | null }).full_name ?? null,
          contact_email: c.contact_email as string | null,
          id: c.id as string,
        }),
      },
    ])
  );

  const { data: esLinks } = await admin
    .from("es_client_assignments")
    .select("client_id, es_user_id")
    .in("client_id", clientIds);

  const esByClient = new Map<string, string[]>();
  for (const link of esLinks ?? []) {
    const cid = link.client_id as string;
    const list = esByClient.get(cid) ?? [];
    list.push(link.es_user_id as string);
    esByClient.set(cid, list);
  }

  function inSupervisorScope(clientId: string, officeId: string | null, esIds: string[]): boolean {
    if (!scope?.officeIds?.length) return true;
    const officeOk = officeId != null && scope.officeIds.includes(officeId);
    const esOk = esIds.some((id) => scope.esUserIds?.includes(id));
    return officeOk || esOk;
  }

  const rows: ActivityLogRow[] = [];
  for (const event of events) {
    const clientId = event.client_id as string;
    const client = clientById.get(clientId);
    const esIds = esByClient.get(clientId) ?? [];
    if (!matchesClientOfficeFilters(filters, clientId, client?.office_id ?? null)) continue;
    if (filters.esUserId && (event.actor_user_id as string | null) !== filters.esUserId) {
      continue;
    }
    if (!inSupervisorScope(clientId, client?.office_id ?? null, esIds)) continue;

    const kind = event.event_kind as string;
    const actorName = actorNames.get(event.actor_user_id as string) ?? "Staff";
    const label = CHANGE_KIND_LABELS[kind] ?? "Contact log change";
    const detail = buildContactLogChangeDetail({
      event_kind: kind,
      before_public_outcome: event.before_public_outcome as string | null,
      after_public_outcome: event.after_public_outcome as string | null,
      before_notes: event.before_notes as string | null,
      after_notes: event.after_notes as string | null,
      metadata: event.metadata as Record<string, unknown> | null,
    });

    rows.push({
      id: event.id as string,
      kind: "change",
      created_at: event.created_at as string,
      client_id: clientId,
      client_name: client?.name ?? null,
      client_email: client?.email ?? null,
      es_user_ids: esIds,
      office_id: client?.office_id ?? null,
      summary: `${label} · ${actorName}`,
      detail,
    });
  }

  return rows;
}

function assignmentRoleLabel(role: string | null | undefined): string {
  const r = (role ?? "").trim().toLowerCase();
  if (r === "transition_specialist") return "TS";
  if (r === "es") return "ES";
  if (r === "supervisor") return "Supervisor";
  if (r === "vocational_director") return "Vocational Director";
  if (r === "transition_director") return "Transition Director";
  return "Specialist";
}

/**
 * Specialist assignment changes for Audit Activity.
 * Merges `client_intake_events` (es_assignment_changed) with historical
 * `es_client_assignment_events`, deduped when both record the same change.
 */
export async function loadAssignmentChangeRows(
  admin: ReturnType<typeof createServiceRoleClient>,
  filters: ActivityLogQueryFilters,
  scope: { officeIds?: string[]; esUserIds?: string[] } | undefined,
  limit = 500
): Promise<ActivityLogRow[]> {
  const [{ data: intakeEvents, error: intakeErr }, { data: kraEvents, error: kraErr }] =
    await Promise.all([
      admin
        .from("client_intake_events")
        .select("id, client_id, actor_user_id, from_value, to_value, metadata, created_at")
        .eq("event_type", ES_ASSIGNMENT_CHANGED_EVENT_TYPE)
        .order("created_at", { ascending: false })
        .limit(limit),
      admin
        .from("es_client_assignment_events")
        .select("id, client_id, es_user_id, actor_user_id, source, effective_at, created_at")
        .order("effective_at", { ascending: false })
        .limit(limit),
    ]);

  if (intakeErr && !/client_intake_events|does not exist|schema cache/i.test(intakeErr.message)) {
    throw new Error(intakeErr.message);
  }
  if (kraErr && !/es_client_assignment_events|does not exist|schema cache/i.test(kraErr.message)) {
    throw new Error(kraErr.message);
  }

  type RawAssignment = {
    id: string;
    clientId: string;
    actorUserId: string | null;
    beforeId: string | null;
    afterId: string | null;
    createdAt: string;
    prefer: boolean;
  };

  const raw: RawAssignment[] = [];
  for (const ev of intakeEvents ?? []) {
    raw.push({
      id: `intake-${ev.id as string}`,
      clientId: ev.client_id as string,
      actorUserId: (ev.actor_user_id as string | null) ?? null,
      beforeId: ((ev.from_value as string | null) ?? "").trim() || null,
      afterId: ((ev.to_value as string | null) ?? "").trim() || null,
      createdAt: ev.created_at as string,
      prefer: true,
    });
  }
  for (const ev of kraEvents ?? []) {
    const createdAt =
      ((ev.effective_at as string | null) ?? (ev.created_at as string | null) ?? "").trim() ||
      new Date(0).toISOString();
    raw.push({
      id: `kra-${ev.id as string}`,
      clientId: ev.client_id as string,
      actorUserId: (ev.actor_user_id as string | null) ?? null,
      beforeId: null,
      afterId: ((ev.es_user_id as string | null) ?? "").trim() || null,
      createdAt,
      prefer: false,
    });
  }

  if (raw.length === 0) return [];

  const mergedKeys = mergeAssignmentAuditEvents(
    raw.map((r) => ({
      id: r.id,
      clientId: r.clientId,
      afterEsUserId: r.afterId,
      createdAtIso: r.createdAt,
      prefer: r.prefer,
    }))
  );
  const byId = new Map(raw.map((r) => [r.id, r]));
  const deduped = mergedKeys
    .map((m) => byId.get(m.id))
    .filter((r): r is RawAssignment => Boolean(r));

  const clientIds = [...new Set(deduped.map((r) => r.clientId))];
  const specialistIds = [
    ...new Set(
      deduped
        .flatMap((r) => [r.beforeId, r.afterId, r.actorUserId])
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    ),
  ];

  const [{ data: clients }, nameById, { data: specialistProfiles }] = await Promise.all([
    admin.from("clients").select("id, contact_email, office_id, full_name").in("id", clientIds),
    loadStaffNameById(admin, specialistIds, "Staff"),
    specialistIds.length > 0
      ? admin.from("profiles").select("id, role").in("id", specialistIds)
      : Promise.resolve({ data: [] as { id: string; role: string | null }[] }),
  ]);

  const roleById = new Map(
    (specialistProfiles ?? []).map((p) => [p.id as string, (p.role as string | null) ?? null])
  );

  const clientById = new Map(
    (clients ?? []).map((c) => [
      c.id as string,
      {
        email: c.contact_email as string | null,
        office_id: c.office_id as string | null,
        name: clientDisplayName({
          full_name: (c as { full_name?: string | null }).full_name ?? null,
          contact_email: c.contact_email as string | null,
          id: c.id as string,
        }),
      },
    ])
  );

  const { data: esLinks } = await admin
    .from("es_client_assignments")
    .select("client_id, es_user_id")
    .in("client_id", clientIds);

  const esByClient = new Map<string, string[]>();
  for (const link of esLinks ?? []) {
    const cid = link.client_id as string;
    const list = esByClient.get(cid) ?? [];
    list.push(link.es_user_id as string);
    esByClient.set(cid, list);
  }

  function inSupervisorScope(clientId: string, officeId: string | null, esIds: string[]): boolean {
    if (!scope?.officeIds?.length) return true;
    const officeOk = officeId != null && scope.officeIds.includes(officeId);
    const esOk = esIds.some((id) => scope.esUserIds?.includes(id));
    return officeOk || esOk;
  }

  const rows: ActivityLogRow[] = [];
  for (const event of deduped) {
    const client = clientById.get(event.clientId);
    const currentEsIds = esByClient.get(event.clientId) ?? [];
    const involvedEsIds = [
      ...new Set(
        [event.beforeId, event.afterId, ...currentEsIds].filter(
          (id): id is string => typeof id === "string" && id.length > 0
        )
      ),
    ];
    if (!matchesClientOfficeFilters(filters, event.clientId, client?.office_id ?? null)) continue;
    if (filters.esUserId) {
      const touched =
        event.beforeId === filters.esUserId ||
        event.afterId === filters.esUserId ||
        event.actorUserId === filters.esUserId;
      if (!touched) continue;
    }
    if (!inSupervisorScope(event.clientId, client?.office_id ?? null, involvedEsIds)) continue;

    const roleId = event.afterId ?? event.beforeId;
    const roleLabel = assignmentRoleLabel(roleId ? roleById.get(roleId) : null);
    const beforeName = event.beforeId
      ? (nameById.get(event.beforeId) ?? "Unknown specialist")
      : "Unassigned";
    const afterName = event.afterId
      ? (nameById.get(event.afterId) ?? "Unknown specialist")
      : "Unassigned";
    const actorName = event.actorUserId
      ? (nameById.get(event.actorUserId) ?? "Staff")
      : "System";

    rows.push({
      id: event.id,
      kind: "assignment",
      created_at: event.createdAt,
      client_id: event.clientId,
      client_name: client?.name ?? null,
      client_email: client?.email ?? null,
      es_user_ids: involvedEsIds,
      office_id: client?.office_id ?? null,
      summary: `${roleLabel} assignment · ${actorName}`,
      detail: formatAssignmentChangeDetail({
        roleLabel,
        beforeName,
        afterName,
        actorName,
      }),
    });
  }

  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return rows.slice(0, limit);
}

export function activityLogsToCsv(rows: ActivityLogRow[]): string {
  const header = [
    "created_at",
    "kind",
    "client_id",
    "client_name",
    "client_email",
    "office_id",
    "es_user_ids",
    "summary",
    "detail",
  ];
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = [
    header.join(","),
    ...rows.map((r) =>
      [
        r.created_at,
        r.kind,
        r.client_id,
        r.client_name ?? "",
        r.client_email ?? "",
        r.office_id ?? "",
        r.es_user_ids.join(";"),
        r.summary,
        r.detail ?? "",
      ]
        .map((v) => escape(String(v)))
        .join(",")
    ),
  ];
  return lines.join("\n");
}
