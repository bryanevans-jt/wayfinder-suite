import { isRemovedFromEsCaseload } from "@wayfinder/supabase/client-archive";
import { filterClientsForDefaultCaseloadVisibility } from "@wayfinder/supabase/archived-caseload-visibility";
import {
  filterRetiredMarketClients,
  retiredMarketContextFromOffices,
} from "@wayfinder/supabase/retired-market";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { intakeVisibleToFieldStaff } from "@wayfinder/supabase/referral-intake";

export type EsCaseloadClientRow = {
  id: string;
  user_id: string | null;
  profile_id: string | null;
  full_name: string | null;
  contact_email: string | null;
  current_service_id: string | null;
  current_stage_id: string | null;
  archived_at: string | null;
  intake_status?: string | null;
  job_start_date?: string | null;
  referred_at?: string | null;
  created_at?: string | null;
  is_demo?: boolean | null;
  authorized_hours?: number | null;
  authorization_end_date?: string | null;
};

export type FetchEsCaseloadOptions = {
  includeArchived?: boolean;
  /** Super Admin ES training demo handoff — show only demo clients on the caseload. */
  trainingDemoHandoff?: boolean;
  /** View as: limit caseload to is_demo clients only. */
  demoClientsOnly?: boolean;
};

function filterCaseloadDemoClients<T extends { is_demo?: boolean | null }>(
  rows: T[],
  demoOnly: boolean
): T[] {
  if (demoOnly) {
    return rows.filter((c) => c.is_demo === true);
  }
  return rows.filter((c) => c.is_demo !== true);
}

export function getEsCaseloadAdmin() {
  try {
    return createServiceRoleClient();
  } catch {
    return null;
  }
}

export async function esIsAssignedToClient(esUserId: string, clientId: string): Promise<boolean> {
  const admin = getEsCaseloadAdmin();
  if (!admin) {
    return false;
  }

  const { data } = await admin
    .from("es_client_assignments")
    .select("client_id")
    .eq("es_user_id", esUserId)
    .eq("client_id", clientId)
    .maybeSingle();

  return Boolean(data);
}

async function loadServicesById(
  admin: NonNullable<ReturnType<typeof getEsCaseloadAdmin>>
): Promise<Map<string, { state: string | null; name: string | null }>> {
  const { data: services } = await admin.from("services").select("id, name, state");
  return new Map(
    (services ?? []).map((s) => [
      s.id as string,
      { state: s.state as string | null, name: s.name as string | null },
    ])
  );
}

async function dropRetiredMarketClients(
  admin: NonNullable<ReturnType<typeof getEsCaseloadAdmin>>,
  rows: Array<
    EsCaseloadClientRow & {
      office_id?: string | null;
      referral_state?: string | null;
    }
  >,
  servicesById?: Map<string, { state: string | null; name: string | null }>
): Promise<EsCaseloadClientRow[]> {
  if (rows.length === 0) {
    return rows;
  }
  const [{ data: offices }, resolvedServices] = await Promise.all([
    admin.from("offices").select("id, state, name"),
    servicesById ? Promise.resolve(servicesById) : loadServicesById(admin),
  ]);
  const ctx = retiredMarketContextFromOffices(
    (offices ?? []).map((o) => ({
      id: o.id as string,
      state: o.state as string | null,
      name: o.name as string | null,
    }))
  );
  return filterRetiredMarketClients(rows, ctx, resolvedServices) as EsCaseloadClientRow[];
}

/**
 * Default caseload (View archived off): active clients, plus archived clients that
 * still owe a monthly report for current/prior-month service or allowance.
 */
async function applyDefaultCaseloadArchiveFilter(
  admin: NonNullable<ReturnType<typeof getEsCaseloadAdmin>>,
  rows: EsCaseloadClientRow[],
  servicesById: Map<string, { state: string | null; name: string | null }>
): Promise<EsCaseloadClientRow[]> {
  const intakeVisible = rows.filter((c) =>
    intakeVisibleToFieldStaff((c as EsCaseloadClientRow).intake_status)
  );
  const serviceNameById = new Map<string, string>();
  for (const [id, meta] of servicesById) {
    if (meta.name) serviceNameById.set(id, meta.name);
  }
  return filterClientsForDefaultCaseloadVisibility(admin, intakeVisible, serviceNameById);
}

export async function fetchEsCaseloadClients(
  esUserId: string,
  options: FetchEsCaseloadOptions = {}
): Promise<{ clients: EsCaseloadClientRow[]; error: string | null }> {
  const {
    includeArchived = false,
    trainingDemoHandoff = false,
    demoClientsOnly = false,
  } = options;
  const demoOnly = trainingDemoHandoff || demoClientsOnly;
  const admin = getEsCaseloadAdmin();
  if (!admin) {
    return { clients: [], error: "Server configuration error" };
  }

  const { data: links, error: linksErr } = await admin
    .from("es_client_assignments")
    .select("client_id")
    .eq("es_user_id", esUserId);

  if (linksErr) {
    return { clients: [], error: linksErr.message };
  }

  const clientIds = (links ?? []).map((l) => l.client_id as string).filter(Boolean);
  if (clientIds.length === 0) {
    return { clients: [], error: null };
  }

  const { data: clientRows, error: clientsErr } = await admin
    .from("clients")
    .select(
      "id, user_id, profile_id, full_name, contact_email, current_service_id, current_stage_id, archived_at, intake_status, job_start_date, referred_at, created_at, office_id, referral_state, is_demo, authorized_hours, authorization_end_date"
    )
    .in("id", clientIds);

  // Older databases may lack roster / archive / job_start_date / auth-hours columns; retry without them.
  if (
    clientsErr?.message.includes("authorized_hours") ||
    clientsErr?.message.includes("authorization_end_date")
  ) {
    const fallback = await admin
      .from("clients")
      .select(
        "id, user_id, profile_id, full_name, contact_email, current_service_id, current_stage_id, archived_at, intake_status, job_start_date, office_id, referral_state, is_demo"
      )
      .in("id", clientIds);
    if (!fallback.error) {
      const rows: EsCaseloadClientRow[] = (fallback.data ?? []).map((c) => ({
        ...(c as EsCaseloadClientRow),
        authorized_hours: null,
        authorization_end_date: null,
      }));
      const servicesById = await loadServicesById(admin);
      let clients = filterCaseloadDemoClients(rows, demoOnly);
      clients = includeArchived
        ? clients
        : await applyDefaultCaseloadArchiveFilter(admin, clients, servicesById);
      clients = await dropRetiredMarketClients(admin, clients, servicesById);
      return { clients, error: null };
    }
  }

  if (
    clientsErr?.message.includes("archived_at") ||
    clientsErr?.message.includes("full_name") ||
    clientsErr?.message.includes("job_start_date")
  ) {
    const fallback = await admin
      .from("clients")
      .select("id, user_id, profile_id, contact_email, current_service_id, current_stage_id")
      .in("id", clientIds);
    if (fallback.error) {
      return { clients: [], error: fallback.error.message };
    }
    const rows = (fallback.data ?? []).map((c) => ({
      ...(c as Omit<EsCaseloadClientRow, "archived_at" | "full_name" | "job_start_date">),
      full_name: null,
      archived_at: null,
      job_start_date: null,
    })) as EsCaseloadClientRow[];
    const servicesById = await loadServicesById(admin);
    let clients = filterCaseloadDemoClients(rows, demoOnly);
    // No archived_at column — treat everyone as active (historical DBs).
    clients = includeArchived
      ? clients
      : clients.filter(
          (c) =>
            !isRemovedFromEsCaseload(c.archived_at) &&
            intakeVisibleToFieldStaff((c as EsCaseloadClientRow).intake_status)
        );
    clients = await dropRetiredMarketClients(admin, clients, servicesById);
    return { clients, error: null };
  }

  if (clientsErr?.message.includes("is_demo")) {
    const fallback = await admin
      .from("clients")
      .select(
        "id, user_id, profile_id, full_name, contact_email, current_service_id, current_stage_id, archived_at, intake_status, job_start_date, office_id, referral_state"
      )
      .in("id", clientIds);
    if (fallback.error) {
      return { clients: [], error: fallback.error.message };
    }
    const servicesById = await loadServicesById(admin);
    const rows = (fallback.data ?? []) as EsCaseloadClientRow[];
    let clients = filterCaseloadDemoClients(rows, demoOnly);
    clients = includeArchived
      ? clients
      : await applyDefaultCaseloadArchiveFilter(admin, clients, servicesById);
    clients = await dropRetiredMarketClients(admin, clients, servicesById);
    return { clients, error: null };
  }

  if (clientsErr) {
    return { clients: [], error: clientsErr.message };
  }

  const servicesById = await loadServicesById(admin);
  const rows = (clientRows ?? []) as EsCaseloadClientRow[];
  let clients = filterCaseloadDemoClients(rows, demoOnly);
  clients = includeArchived
    ? clients
    : await applyDefaultCaseloadArchiveFilter(admin, clients, servicesById);

  clients = await dropRetiredMarketClients(admin, clients, servicesById);

  return { clients, error: null };
}
