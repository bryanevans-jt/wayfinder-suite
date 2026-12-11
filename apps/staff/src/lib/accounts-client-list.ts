/**
 * Read-only org client list for Accounts Specialist (and other canViewClientProfiles
 * non–field-specialist roles). Service-role reads after app role check.
 */

import {
  clientDisplayNameFromRosterAndProfile,
  clientNameSortKey,
  compareClientNameSortKeys,
  displayServiceCatalogName,
} from "@wayfinder/branding";
import { vocationalDirectorMaySeeClient } from "@wayfinder/supabase/director-scope";
import {
  canViewClientProfiles,
  isFieldSpecialistRole,
} from "@wayfinder/supabase/roles";
import {
  fetchAllPostgrestRows,
  fetchAllPostgrestRowsByIn,
} from "@wayfinder/supabase/postgrest-fetch-all";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CLIENT_PIPELINE_WHERE_LABELS,
  clientPipelineWhere,
  type ClientPipelineWhere,
} from "@/lib/client-pipeline-where";
import { loadStaffNameById } from "@/lib/staff-names";

export { CLIENT_PIPELINE_WHERE_LABELS, type ClientPipelineWhere };

export type AccountsClientListRow = {
  clientId: string;
  clientName: string;
  contactEmail: string | null;
  sortLastName: string;
  sortFirstName: string;
  serviceName: string | null;
  stageTitle: string | null;
  assignedEsName: string | null;
  counselorName: string | null;
  /** Full GVRA office name (e.g. "Valdosta - District 1"). */
  officeName: string | null;
  supervisorName: string | null;
  /** ISO timestamp when closed/archived; null for active clients. */
  archivedAt: string | null;
  /** Same pipeline bucket as the admin portal "Where they are" filter. */
  whereKey: ClientPipelineWhere;
};

export type AccountsClientListSortKey =
  | "client"
  | "specialist"
  | "counselor"
  | "office";

export type AccountsClientListSortDir = "asc" | "desc";

function textSortValue(value: string | null | undefined): string {
  return (value ?? "").trim();
}

/** Accounts Clients list: view profiles, but not the ES/TS caseload board. */
export function canAccessAccountsClientsList(
  role: string | null | undefined
): boolean {
  return canViewClientProfiles(role) && !isFieldSpecialistRole(role);
}

export type AccountsClientListFilters = {
  /** Exact Employment Specialist display name; empty = all. */
  specialist?: string;
  /** Exact counselor display name; empty = all. */
  counselor?: string;
  /** Exact GVRA office name; empty = all. */
  office?: string;
  /** Pipeline "where they are" key; empty = all. */
  where?: ClientPipelineWhere | "";
  /** Exact current service display name; empty = all. */
  service?: string;
  /** Exact stage title (as shown in the Stage column); empty = all. */
  stage?: string;
};

export type AccountsClientFilterOptionField =
  | "assignedEsName"
  | "counselorName"
  | "officeName"
  | "serviceName"
  | "stageTitle";

/** Unique trimmed non-empty labels from rows, sorted alphabetically. */
export function collectAccountsClientFilterOptions(
  rows: readonly AccountsClientListRow[],
  field: AccountsClientFilterOptionField
): string[] {
  const values = new Set<string>();
  for (const row of rows) {
    const label = textSortValue(row[field]);
    if (label) values.add(label);
  }
  return Array.from(values).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })
  );
}

/**
 * Pure: filter by client name/email search and optional exact dropdowns matching
 * the admin portal Clients filter bar (plus service).
 */
export function filterAccountsClientListRows(
  rows: readonly AccountsClientListRow[],
  query: string,
  filters?: AccountsClientListFilters
): AccountsClientListRow[] {
  const q = query.trim().toLowerCase();
  const specialist = textSortValue(filters?.specialist);
  const counselor = textSortValue(filters?.counselor);
  const office = textSortValue(filters?.office);
  const service = textSortValue(filters?.service);
  const stage = textSortValue(filters?.stage);
  const where = (filters?.where ?? "") as "" | ClientPipelineWhere;

  return rows.filter((row) => {
    if (specialist && textSortValue(row.assignedEsName) !== specialist) return false;
    if (counselor && textSortValue(row.counselorName) !== counselor) return false;
    if (office && textSortValue(row.officeName) !== office) return false;
    if (service && textSortValue(row.serviceName) !== service) return false;
    if (stage && textSortValue(row.stageTitle) !== stage) return false;
    if (where && row.whereKey !== where) return false;
    if (!q) return true;
    const name = row.clientName.toLowerCase();
    const email = (row.contactEmail ?? "").toLowerCase();
    return name.includes(q) || email.includes(q);
  });
}

/**
 * Compare two optional labels. Empty/null values always sort after named values
 * (regardless of asc/desc direction applied by the caller).
 */
export function compareAccountsClientOptionalLabel(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  const left = textSortValue(a);
  const right = textSortValue(b);
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return left.localeCompare(right, undefined, { sensitivity: "base", numeric: true });
}

function compareAccountsClientListByKey(
  a: AccountsClientListRow,
  b: AccountsClientListRow,
  sortKey: AccountsClientListSortKey
): number {
  if (sortKey === "specialist") {
    return compareAccountsClientOptionalLabel(a.assignedEsName, b.assignedEsName);
  }
  if (sortKey === "counselor") {
    return compareAccountsClientOptionalLabel(a.counselorName, b.counselorName);
  }
  if (sortKey === "office") {
    return compareAccountsClientOptionalLabel(a.officeName, b.officeName);
  }
  return compareClientNameSortKeys(
    {
      lastName: a.sortLastName,
      firstName: a.sortFirstName,
      displayName: a.clientName,
    },
    {
      lastName: b.sortLastName,
      firstName: b.sortFirstName,
      displayName: b.clientName,
    }
  );
}

/**
 * Pure client-directory sort. Missing specialist/counselor/office values stay
 * at the end for both directions; ties break on client name.
 */
export function sortAccountsClientListRows(
  rows: readonly AccountsClientListRow[],
  sortKey: AccountsClientListSortKey,
  sortDir: AccountsClientListSortDir
): AccountsClientListRow[] {
  const dir = sortDir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const primary = compareAccountsClientListByKey(a, b, sortKey);
    if (primary !== 0) {
      // Keep empties last even when descending named values.
      const aEmpty =
        sortKey !== "client" &&
        !textSortValue(
          sortKey === "specialist"
            ? a.assignedEsName
            : sortKey === "counselor"
              ? a.counselorName
              : a.officeName
        );
      const bEmpty =
        sortKey !== "client" &&
        !textSortValue(
          sortKey === "specialist"
            ? b.assignedEsName
            : sortKey === "counselor"
              ? b.counselorName
              : b.officeName
        );
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
      return primary * dir;
    }
    return compareClientNameSortKeys(
      {
        lastName: a.sortLastName,
        firstName: a.sortFirstName,
        displayName: a.clientName,
      },
      {
        lastName: b.sortLastName,
        firstName: b.sortFirstName,
        displayName: b.clientName,
      }
    );
  });
}

/**
 * Resolve supervisor user id: prefer clients.supervisor_user_id, else first
 * supervisor linked to the assigned ES via supervisor_es_assignments.
 */
export function resolveAccountsClientSupervisorUserId(opts: {
  clientSupervisorUserId: string | null | undefined;
  assignedEsUserId: string | null | undefined;
  supervisorByEsUserId: ReadonlyMap<string, string>;
}): string | null {
  const direct = (opts.clientSupervisorUserId ?? "").trim();
  if (direct) return direct;
  const esId = (opts.assignedEsUserId ?? "").trim();
  if (!esId) return null;
  return opts.supervisorByEsUserId.get(esId) ?? null;
}

export async function loadAccountsClientsList(
  admin: SupabaseClient,
  options?: {
    demoClientsOnly?: boolean;
    /**
     * Accounts / non–vocational-director directory: when true, include Closed/Archived
     * clients (clearly labeled in the UI). Default stays active-only.
     * Read-only — does not grant edit or reactivate powers.
     */
    includeArchived?: boolean;
    /**
     * Vocational director directory: include archived, exclude discarded + demo
     * (unless demoClientsOnly preview, which shows demo rows only and still excludes discarded).
     */
    vocationalDirectorScope?: boolean;
  }
): Promise<AccountsClientListRow[]> {
  const demoClientsOnly = options?.demoClientsOnly === true;
  const vocationalDirectorScope = options?.vocationalDirectorScope === true;
  const includeArchived = options?.includeArchived === true || vocationalDirectorScope;
  const clientsRaw = await fetchAllPostgrestRows<{
    id: string;
    full_name: string | null;
    contact_email: string | null;
    user_id: string | null;
    profile_id: string | null;
    current_service_id: string | null;
    current_stage_id: string | null;
    supervisor_user_id: string | null;
    counselor_id: string | null;
    office_id: string | null;
    is_demo: boolean | null;
    archived_at: string | null;
    intake_status: string | null;
  }>(
    admin,
    "clients",
    "id, full_name, contact_email, user_id, profile_id, current_service_id, current_stage_id, supervisor_user_id, counselor_id, office_id, is_demo, archived_at, intake_status",
    {
      order: { column: "id", ascending: true },
      applyFilters: (q) => {
        if (vocationalDirectorScope) {
          // Archived stay visible. Discarded/demo excluded in post-filter (case-insensitive);
          // keep null intake_status / is_demo rows eligible at the query layer.
          if (demoClientsOnly) {
            return q.eq("is_demo", true);
          }
          return q.or("is_demo.is.null,is_demo.eq.false");
        }
        let filtered = q.eq("is_demo", demoClientsOnly);
        if (!includeArchived) {
          filtered = filtered.is("archived_at", null);
        }
        return filtered;
      },
    }
  );

  const clients = vocationalDirectorScope
    ? clientsRaw.filter((c) => {
        if (demoClientsOnly) {
          return (
            c.is_demo === true &&
            vocationalDirectorMaySeeClient({
              intakeStatus: c.intake_status,
              isDemo: false, // already restricted to demo rows for preview
            })
          );
        }
        return vocationalDirectorMaySeeClient({
          intakeStatus: c.intake_status,
          isDemo: c.is_demo,
        });
      })
    : clientsRaw;

  if (clients.length === 0) return [];

  const clientIds = clients.map((c) => c.id);
  const profileIds = [
    ...new Set(
      clients
        .flatMap((c) => [c.user_id, c.profile_id])
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const serviceIds = [
    ...new Set(
      clients.map((c) => c.current_service_id).filter((id): id is string => Boolean(id))
    ),
  ];
  const stageIds = [
    ...new Set(
      clients.map((c) => c.current_stage_id).filter((id): id is string => Boolean(id))
    ),
  ];
  const counselorIds = [
    ...new Set(
      clients.map((c) => c.counselor_id).filter((id): id is string => Boolean(id))
    ),
  ];
  const officeIds = [
    ...new Set(
      clients.map((c) => c.office_id).filter((id): id is string => Boolean(id))
    ),
  ];

  const [profiles, services, stages, counselors, offices, assignments, supervisorLinks] =
    await Promise.all([
      profileIds.length === 0
        ? Promise.resolve([])
        : fetchAllPostgrestRowsByIn<{
            id: string;
            full_name: string | null;
            first_name: string | null;
            last_name: string | null;
          }>(
            admin,
            "profiles",
            "id, full_name, first_name, last_name",
            "id",
            profileIds,
            { order: { column: "id", ascending: true } }
          ),
      serviceIds.length === 0
        ? Promise.resolve([])
        : fetchAllPostgrestRowsByIn<{ id: string; name: string | null }>(
            admin,
            "services",
            "id, name",
            "id",
            serviceIds,
            { order: { column: "id", ascending: true } }
          ),
      stageIds.length === 0
        ? Promise.resolve([])
        : fetchAllPostgrestRowsByIn<{ id: string; title: string | null }>(
            admin,
            "service_milestones",
            "id, title",
            "id",
            stageIds,
            { order: { column: "id", ascending: true } }
          ),
      counselorIds.length === 0
        ? Promise.resolve([])
        : fetchAllPostgrestRowsByIn<{ id: string; full_name: string | null }>(
            admin,
            "counselors",
            "id, full_name",
            "id",
            counselorIds,
            { order: { column: "id", ascending: true } }
          ),
      officeIds.length === 0
        ? Promise.resolve([])
        : fetchAllPostgrestRowsByIn<{ id: string; name: string | null }>(
            admin,
            "offices",
            "id, name",
            "id",
            officeIds,
            { order: { column: "id", ascending: true } }
          ),
      fetchAllPostgrestRowsByIn<{ client_id: string; es_user_id: string }>(
        admin,
        "es_client_assignments",
        "client_id, es_user_id",
        "client_id",
        clientIds,
        { order: { column: "client_id", ascending: true } }
      ),
      admin.from("supervisor_es_assignments").select("supervisor_user_id, es_user_id"),
    ]);

  const profileById = new Map(profiles.map((p) => [p.id, p]));
  const serviceById = new Map(services.map((s) => [s.id, s]));
  const stageById = new Map(stages.map((s) => [s.id, s]));
  const counselorById = new Map(counselors.map((c) => [c.id, c]));
  const officeById = new Map(offices.map((o) => [o.id, o]));

  const esByClient = new Map<string, string>();
  for (const row of assignments) {
    if (!esByClient.has(row.client_id) && row.es_user_id) {
      esByClient.set(row.client_id, row.es_user_id);
    }
  }

  const supervisorByEs = new Map<string, string>();
  for (const link of supervisorLinks.data ?? []) {
    const esId = link.es_user_id as string;
    const supId = link.supervisor_user_id as string;
    if (esId && supId && !supervisorByEs.has(esId)) {
      supervisorByEs.set(esId, supId);
    }
  }

  const staffIds = [
    ...new Set(
      [
        ...esByClient.values(),
        ...clients.map((c) => c.supervisor_user_id).filter((id): id is string => Boolean(id)),
        ...supervisorByEs.values(),
      ].filter(Boolean)
    ),
  ];
  const staffNames = await loadStaffNameById(admin, staffIds, "Staff");

  const rows: AccountsClientListRow[] = clients.map((client) => {
    const profile =
      profileById.get(client.user_id ?? "") ??
      profileById.get(client.profile_id ?? "") ??
      null;
    const displayName = clientDisplayNameFromRosterAndProfile(client, profile);
    const sort = clientNameSortKey({
      displayName,
      first_name: profile?.first_name,
      last_name: profile?.last_name,
    });
    const service = client.current_service_id
      ? serviceById.get(client.current_service_id)
      : null;
    const stage = client.current_stage_id
      ? stageById.get(client.current_stage_id)
      : null;
    const esUserId = esByClient.get(client.id) ?? null;
    const supervisorUserId = resolveAccountsClientSupervisorUserId({
      clientSupervisorUserId: client.supervisor_user_id,
      assignedEsUserId: esUserId,
      supervisorByEsUserId: supervisorByEs,
    });
    const counselor = client.counselor_id
      ? counselorById.get(client.counselor_id)
      : null;
    const office = client.office_id ? officeById.get(client.office_id) : null;
    const officeName = (office?.name ?? "").trim() || null;
    const stageTitle = stage?.title ?? null;
    const archivedAt = (client.archived_at as string | null) ?? null;
    const contactEmail = (client.contact_email ?? "").trim() || null;

    return {
      clientId: client.id,
      clientName: displayName,
      contactEmail,
      sortLastName: sort.lastName,
      sortFirstName: sort.firstName,
      serviceName: service?.name
        ? displayServiceCatalogName(service.name)
        : null,
      stageTitle,
      assignedEsName: esUserId
        ? (staffNames.get(esUserId) ?? "Employment Specialist")
        : null,
      counselorName: counselor
        ? (counselor.full_name ?? "").trim() || "Counselor"
        : null,
      officeName,
      supervisorName: supervisorUserId
        ? (staffNames.get(supervisorUserId) ?? "Supervisor")
        : null,
      archivedAt,
      whereKey: clientPipelineWhere({
        archived_at: archivedAt,
        intake_status: client.intake_status,
        current_stage_id: client.current_stage_id,
        stage_title: stageTitle,
      }),
    };
  });

  return sortAccountsClientListRows(rows, "client", "asc");
}
