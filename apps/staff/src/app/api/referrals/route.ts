import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import {
  activateReferralToFirstStage,
  addAuthorizationToExistingClientFromReferral,
  canAccessHospitalityIntake,
  canAssignReferralFieldSpecialist,
  canCreateOrActivateClients,
  canManageReferrals,
  loadDirectReferralAssignEnabled,
  createPublicReferral,
  createReferralFromPriorEnrollment,
  findPossibleDuplicateClients,
  linkReferralPriorEnrollment,
  priorEnrollmentOutcomeLabel,
  setReferralPendingAuthorization,
  restoreReferralFromDiscarded,
  updateReferralClientInfo,
  isReferralQueueSearchUuid,
  loadReferralQueueEsAssignedExtras,
  normalizedClientIntakeStatus,
  referralQueueClientSelectColumns,
  referralQueueListFilter,
  referralQueueRowMembership,
  type PublicReferralPayload,
  type ReferralState,
} from "@wayfinder/supabase/referral-intake";
import { assignReferralFieldSpecialist } from "@wayfinder/supabase/referral-field-specialists";
import {
  canAddClientAuthorization,
  parseAuthorizationEndDate,
  parseOptionalAuthorizationStartDate,
  parseAuthorizedHours,
  serviceAllowsAuthorizationHoursAndEndDateFields,
  validateOptionalAuthorizationEndAgainstStart,
} from "@wayfinder/supabase/referral-authorization-fields";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import { provisionCounselorLoginAfterReferral } from "@/lib/portal-staff-users";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const session = await getAppSession();
  if (!session || !canManageReferrals(session.effectiveRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const includeActive =
    searchParams.get("includeActive") === "1" ||
    searchParams.get("includeAssigned") === "1";
  const status = searchParams.get("status");
  const clientIdParam = (searchParams.get("clientId") ?? "").trim();
  const searchQuery = (searchParams.get("q") ?? "").trim().replace(/[%_,]/g, "");
  const searchActive =
    searchQuery.length >= 2 ||
    isReferralQueueSearchUuid(searchQuery) ||
    isReferralQueueSearchUuid(clientIdParam);
  const includeActiveEffective = includeActive || searchActive;

  const admin = createServiceRoleClient();
  const directReferralAssignEnabled = await loadDirectReferralAssignEnabled(admin);
  const canAssignFieldSpecialist = canAssignReferralFieldSpecialist(session.effectiveRole);

  const clientSelect = referralQueueClientSelectColumns();
  type ClientListRow = Record<string, unknown>;

  let query = admin
    .from("clients")
    .select(clientSelect)
    .order("referred_at", { ascending: false, nullsFirst: false });

  if (status && ["new_referral", "pending_authorization", "active"].includes(status)) {
    query = query.eq("intake_status", status);
    if (status === "active") {
      query = query.not("referred_at", "is", null);
    }
  } else {
    query = query.or(referralQueueListFilter(includeActive));
  }

  const explicitId =
    (isReferralQueueSearchUuid(clientIdParam) ? clientIdParam : "") ||
    (isReferralQueueSearchUuid(searchQuery) ? searchQuery : "");

  const isTextSearch = searchQuery.length >= 2 && !explicitId;
  let rows: ClientListRow[] | null = null;
  let error = null as { message: string } | null;

  if (!isTextSearch && !explicitId) {
    const { data: rowsData, error: listErr } = await query.limit(500);
    rows = (rowsData ?? null) as ClientListRow[] | null;
    error = listErr;
  }

  async function filterSearchRows(
    searchRows: Array<Record<string, unknown>> | null,
    options: { byExplicitId?: boolean } = {}
  ): Promise<ClientListRow[]> {
    const ids = (searchRows ?? []).map((r) => r.id as string).filter(Boolean);
    const { data: esLinks } = ids.length
      ? await admin.from("es_client_assignments").select("client_id").in("client_id", ids)
      : { data: [] as { client_id: string }[] };
    const assignedClientIds = new Set((esLinks ?? []).map((l) => l.client_id as string));
    return (searchRows ?? []).filter((row) => {
      if (options.byExplicitId) {
        if ((row.archived_at as string | null | undefined)?.trim()) return false;
        return normalizedClientIntakeStatus(row.intake_status as string | null) !== "discarded";
      }
      if (status && ["new_referral", "pending_authorization", "active"].includes(status)) {
        return (row.intake_status as string) === status;
      }
      return referralQueueRowMembership(row, {
        includeActive: includeActiveEffective,
        assignedClientIds,
      });
    });
  }

  async function searchClientsByText(query: string): Promise<ClientListRow[]> {
    const pattern = `%${query}%`;
    const [byName, byEmail, byAuth] = await Promise.all([
      admin.from("clients").select(clientSelect).ilike("full_name", pattern).limit(80),
      admin.from("clients").select(clientSelect).ilike("contact_email", pattern).limit(80),
      admin
        .from("clients")
        .select(clientSelect)
        .ilike("authorization_number", pattern)
        .limit(80),
    ]);
    const firstErr = byName.error ?? byEmail.error ?? byAuth.error;
    if (firstErr) {
      throw firstErr;
    }
    const merged = new Map<string, ClientListRow>();
    const nameRows = (byName.data ?? []) as unknown as ClientListRow[];
    const emailRows = (byEmail.data ?? []) as unknown as ClientListRow[];
    const authRows = (byAuth.data ?? []) as unknown as ClientListRow[];
    for (const row of [...nameRows, ...emailRows, ...authRows]) {
      merged.set(row.id as string, row);
    }
    return [...merged.values()];
  }

  if (explicitId) {
    const { data: byId, error: byIdErr } = await admin
      .from("clients")
      .select(clientSelect)
      .eq("id", explicitId)
      .maybeSingle();
    if (byIdErr) {
      error = byIdErr;
    } else if (byId) {
      rows = await filterSearchRows([byId as unknown as Record<string, unknown>], {
        byExplicitId: true,
      });
    } else {
      rows = [];
    }
  } else if (searchQuery.length >= 2) {
    try {
      const searchRows = await searchClientsByText(searchQuery);
      rows = await filterSearchRows(searchRows as Array<Record<string, unknown>>);
    } catch (searchErr) {
      return NextResponse.json(
        { error: searchErr instanceof Error ? searchErr.message : "Referral search failed" },
        { status: 500 }
      );
    }
    if (!(rows?.length)) {
      const extras = await loadReferralQueueEsAssignedExtras(admin, new Set(), true);
      const needle = searchQuery.toLowerCase();
      const matched = extras.filter((row) => {
        const name = String(row.full_name ?? "").toLowerCase();
        const email = String(row.contact_email ?? "").toLowerCase();
        const auth = String(row.authorization_number ?? "").toLowerCase();
        return name.includes(needle) || email.includes(needle) || auth.includes(needle);
      });
      rows = await filterSearchRows(matched);
    }
  }
  if (
    error?.message.includes("prior_client_id") ||
    /authorized_hours|authorization_end_date/i.test(error?.message ?? "")
  ) {
    const errMsg = error?.message ?? "";
    const fallbackSelect = errMsg.includes("prior_client_id")
      ? "id, full_name, contact_email, intake_status, referral_state, referred_at, intake_status_changed_at, current_service_id, current_stage_id, office_id, counselor_id, authorization_number, authorized_hours, authorization_end_date, date_of_birth, primary_phone, gender, ethnicity, disability_history, created_at"
      : referralQueueClientSelectColumns().replace(
          ", authorized_hours, authorization_end_date",
          ""
        );
    const fallback = admin
      .from("clients")
      .select(fallbackSelect)
      .order("referred_at", { ascending: true, nullsFirst: false });
    let retriedQuery = fallback.order("referred_at", { ascending: false, nullsFirst: false });
    if (status && ["new_referral", "pending_authorization", "active"].includes(status)) {
      retriedQuery = retriedQuery.eq("intake_status", status);
      if (status === "active") {
        retriedQuery = retriedQuery.not("referred_at", "is", null);
      }
    } else {
      retriedQuery = retriedQuery.or(referralQueueListFilter(includeActive));
    }
    const retried = await retriedQuery.limit(500);
    rows = (retried.data ?? []) as unknown as ClientListRow[];
    error = retried.error;
    if (!error && explicitId) {
      const { data: byId, error: byIdErr } = await admin
        .from("clients")
        .select(fallbackSelect)
        .eq("id", explicitId)
        .maybeSingle();
      if (byIdErr) error = byIdErr;
      else
        rows = await filterSearchRows(
          byId ? [byId as unknown as Record<string, unknown>] : [],
          { byExplicitId: true }
        );
    } else if (!error && searchQuery.length >= 2) {
      try {
        const searchRows = await searchClientsByText(searchQuery);
        rows = await filterSearchRows(searchRows as Array<Record<string, unknown>>);
      } catch (searchErr) {
        return NextResponse.json(
          { error: searchErr instanceof Error ? searchErr.message : "Referral search failed" },
          { status: 500 }
        );
      }
    }
  }
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let list = rows ?? [];
  // Browse with Include Active only — never append every ES-assigned client during search.
  if (includeActive && !searchQuery && !explicitId) {
    const extras = await loadReferralQueueEsAssignedExtras(
      admin,
      new Set(list.map((r) => r.id as string)),
      true
    );
    if (extras.length) {
      const byId = new Map(list.map((row) => [row.id as string, row]));
      for (const extra of extras) {
        byId.set(extra.id as string, extra as (typeof list)[number]);
      }
      list = [...byId.values()];
    }
  }
  const clientIds = list.map((r) => r.id as string);
  const { data: esLinks } = clientIds.length
    ? await admin.from("es_client_assignments").select("client_id, es_user_id").in("client_id", clientIds)
    : { data: [] as { client_id: string; es_user_id: string }[] };

  const assigneeByClient = Object.fromEntries(
    (esLinks ?? []).map((l) => [l.client_id as string, l.es_user_id as string])
  );
  const assigned = new Set(Object.keys(assigneeByClient));

  const counselorIds = [...new Set(list.map((r) => r.counselor_id).filter(Boolean))] as string[];
  const serviceIds = [...new Set(list.map((r) => r.current_service_id).filter(Boolean))] as string[];
  const stageIds = [...new Set(list.map((r) => r.current_stage_id).filter(Boolean))] as string[];
  const [{ data: counselors }, { data: services }, { data: stages }] = await Promise.all([
    counselorIds.length
      ? admin.from("counselors").select("id, full_name, contact_email").in("id", counselorIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string; contact_email: string | null }[] }),
    serviceIds.length
      ? admin.from("services").select("id, name").in("id", serviceIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    stageIds.length
      ? admin.from("service_milestones").select("id, name, title").in("id", stageIds)
      : Promise.resolve({
          data: [] as { id: string; name: string | null; title: string | null }[],
        }),
  ]);

  const counselorName = Object.fromEntries(
    (counselors ?? []).map((c) => [c.id, c.full_name as string])
  );
  const serviceName = Object.fromEntries((services ?? []).map((s) => [s.id, s.name as string]));
  const stageNames = Object.fromEntries(
    (stages ?? []).map((s) => [
      s.id,
      ((s.title as string | null) || (s.name as string | null) || "").trim() || null,
    ])
  );

  const enriched = [];
  const duplicateLists: Array<
    Awaited<ReturnType<typeof findPossibleDuplicateClients>>
  > = [];
  for (const row of list) {
    const duplicates = await findPossibleDuplicateClients(admin, {
      fullName: (row.full_name as string) || "",
      dateOfBirth: row.date_of_birth as string | null,
      contactEmail: row.contact_email as string | null,
      counselorId: (row.counselor_id as string | null) ?? null,
      officeId: (row.office_id as string | null) ?? null,
    });
    duplicateLists.push(duplicates);
  }

  const allDuplicateIds = [
    ...new Set(duplicateLists.flatMap((dupes) => dupes.map((d) => d.id))),
  ];
  const duplicatePriorIds = [
    ...new Set(
      duplicateLists.flatMap((dupes) =>
        dupes.filter((d) => d.archived_at).map((d) => d.id)
      )
    ),
  ];
  const priorStageByClient: Record<string, string | null> = {};
  const duplicateServiceByClient: Record<string, string | null> = {};
  const duplicateStageIds = new Set<string>();
  if (allDuplicateIds.length) {
    const { data: dupeMeta } = await admin
      .from("clients")
      .select("id, current_stage_id, current_service_id")
      .in("id", allDuplicateIds);
    for (const p of dupeMeta ?? []) {
      duplicateServiceByClient[p.id as string] =
        (p.current_service_id as string | null) ?? null;
      if (duplicatePriorIds.includes(p.id as string) && p.current_stage_id) {
        duplicateStageIds.add(p.current_stage_id as string);
        priorStageByClient[p.id as string] = p.current_stage_id as string;
      }
    }
  }

  const duplicateStageNames: Record<string, string | null> = {};
  if (duplicateStageIds.size) {
    const { data: dupStages } = await admin
      .from("service_milestones")
      .select("id, name, title")
      .in("id", [...duplicateStageIds]);
    for (const s of dupStages ?? []) {
      duplicateStageNames[s.id as string] =
        ((s.title as string | null) || (s.name as string | null) || "").trim() || null;
    }
  }

  for (let i = 0; i < list.length; i++) {
    const row = list[i]!;
    const duplicates = duplicateLists[i] ?? [];
    enriched.push({
      ...row,
      counselorName: row.counselor_id ? counselorName[row.counselor_id as string] ?? null : null,
      serviceName: row.current_service_id
        ? serviceName[row.current_service_id as string] ?? null
        : null,
      stageName: row.current_stage_id
        ? stageNames[row.current_stage_id as string] ?? null
        : null,
      hasEsAssignment: assigned.has(row.id as string),
      fieldAssigneeUserId: assigneeByClient[row.id as string] ?? null,
      possibleDuplicates: duplicates
        .filter((d) => d.id !== row.id)
        .map((d) => {
          const stageId = priorStageByClient[d.id] ?? null;
          const stageTitle = stageId ? duplicateStageNames[stageId] ?? null : null;
          return {
            ...d,
            matchedFields: d.matchedFields ?? [],
            current_service_id: duplicateServiceByClient[d.id] ?? null,
            priorOutcomeLabel: priorEnrollmentOutcomeLabel(stageTitle),
          };
        }),
    });
  }

  return NextResponse.json({
    clients: enriched,
    directReferralAssignEnabled,
    canAssignFieldSpecialist,
    canAddAuthorizationToExisting: canAddClientAuthorization(session.effectiveRole),
    canCreateOrActivateClients: canCreateOrActivateClients(session.effectiveRole),
  });
}

/** Manual staff referral / Begin New Service — creates a clients row (admin tier only). */
export async function POST(request: Request) {
  const session = await getAppSession();
  if (!session || !canCreateOrActivateClients(session.effectiveRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: PublicReferralPayload & { state?: ReferralState };
  try {
    body = (await request.json()) as PublicReferralPayload & { state?: ReferralState };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const state = body.state;
  if (state !== "GA") {
    return NextResponse.json({ error: "State must be GA" }, { status: 400 });
  }

  const { state: _state, ...payload } = body;
  void _state;

  const admin = createServiceRoleClient();

  const fromPrior = (body as { fromPriorClientId?: string }).fromPriorClientId?.trim();
  if (fromPrior) {
    const createdFromPrior = await createReferralFromPriorEnrollment(admin, {
      priorClientId: fromPrior,
      actorUserId: session.effectiveUserId,
      state,
      payload,
      source: "begin_new_service",
    });
    if ("error" in createdFromPrior) {
      return NextResponse.json({ error: createdFromPrior.error }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      clientId: createdFromPrior.clientId,
      fromPrior: true,
    });
  }

  const created = await createPublicReferral(admin, state, payload, {
    source: "manual",
    actorUserId: session.effectiveUserId,
    skipCounselorEmailAllowlist: true,
  });

  if ("error" in created) {
    return NextResponse.json({ error: created.error }, { status: created.status ?? 400 });
  }

  const counselorEmail = (payload.counselorEmail ?? "").trim().toLowerCase();
  if (counselorEmail) {
    await provisionCounselorLoginAfterReferral(admin, counselorEmail);
  }

  return NextResponse.json({
    ok: true,
    clientId: created.clientId,
    possibleDuplicates: created.duplicates.length,
  });
}

export async function PATCH(request: Request) {
  const session = await getAppSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await request.json()) as {
    clientId?: string;
    action?:
      | "pending_authorization"
      | "activate"
      | "discard"
      | "update_info"
      | "link_prior"
      | "assign_field_specialist"
      | "restore"
      | "add_authorization_to_existing";
    authorizationNumber?: string;
    overrideReason?: string;
    stageId?: string;
    priorClientId?: string | null;
    existingClientId?: string;
    fieldSpecialistUserId?: string | null;
    serviceId?: string;
    startDate?: string;
    endDate?: string;
    authorizedHours?: string | number | null;
    notes?: string;
    info?: Parameters<typeof updateReferralClientInfo>[1]["patch"];
  };

  if (!body.clientId || !body.action) {
    return NextResponse.json({ error: "clientId and action required" }, { status: 400 });
  }

  const canQueue = canManageReferrals(session.effectiveRole);
  const canCreateActivate = canCreateOrActivateClients(session.effectiveRole);
  const canIntakeEdit =
    canQueue || (body.action === "update_info" && canAccessHospitalityIntake(session.effectiveRole));
  if (!canIntakeEdit) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createServiceRoleClient();
  const actor = session.effectiveUserId;

  if (body.action === "assign_field_specialist") {
    if (!canAssignReferralFieldSpecialist(session.effectiveRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const specialistId = (body.fieldSpecialistUserId ?? "").trim();
    if (!specialistId) {
      return NextResponse.json({ error: "Select a field specialist." }, { status: 400 });
    }
    const result = await assignReferralFieldSpecialist(admin, {
      clientId: body.clientId,
      fieldSpecialistUserId: specialistId,
      actorUserId: actor,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === "link_prior") {
    if (!canCreateActivate) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = await linkReferralPriorEnrollment(admin, {
      clientId: body.clientId,
      priorClientId: body.priorClientId ?? null,
      actorUserId: actor,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === "update_info") {
    const result = await updateReferralClientInfo(admin, {
      clientId: body.clientId,
      actorUserId: actor,
      actorRole: session.effectiveRole,
      patch: body.info ?? {},
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === "pending_authorization") {
    if (!canCreateActivate) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = await setReferralPendingAuthorization(admin, {
      clientId: body.clientId,
      actorUserId: actor,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === "activate") {
    if (!canCreateActivate) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = await activateReferralToFirstStage(admin, {
      clientId: body.clientId,
      actorUserId: actor,
      authorizationNumber: body.authorizationNumber,
      overrideReason: body.overrideReason,
      stageId: body.stageId,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === "discard") {
    const { data: before } = await admin
      .from("clients")
      .select("intake_status")
      .eq("id", body.clientId)
      .maybeSingle();
    const nowIso = new Date().toISOString();
    const { error } = await admin
      .from("clients")
      .update({
        intake_status: "discarded",
        intake_status_changed_at: nowIso,
        last_activity_at: nowIso,
      })
      .eq("id", body.clientId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    await admin.from("client_intake_events").insert({
      client_id: body.clientId,
      actor_user_id: actor,
      event_type: "discarded",
      from_value: (before?.intake_status as string | null) ?? null,
      to_value: "discarded",
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "add_authorization_to_existing") {
    if (!canQueue || !canAddClientAuthorization(session.effectiveRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const existingClientId = (body.existingClientId ?? "").trim();
    const serviceId = (body.serviceId ?? "").trim();
    if (!existingClientId) {
      return NextResponse.json({ error: "existingClientId is required." }, { status: 400 });
    }
    if (!serviceId) {
      return NextResponse.json({ error: "Service is required." }, { status: 400 });
    }
    const { data: service } = await admin
      .from("services")
      .select("name")
      .eq("id", serviceId)
      .maybeSingle();
    if (!service || !serviceAllowsAuthorizationHoursAndEndDateFields(service.name as string)) {
      return NextResponse.json(
        { error: "A valid service is required to add an authorization." },
        { status: 400 }
      );
    }
    const startParsed = parseOptionalAuthorizationStartDate(body.startDate);
    if (!startParsed.ok) {
      return NextResponse.json({ error: startParsed.error }, { status: 400 });
    }
    const startDate =
      startParsed.value ?? localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
    const end = parseAuthorizationEndDate(body.endDate);
    if (!end.ok) {
      return NextResponse.json({ error: end.error }, { status: 400 });
    }
    const hours = parseAuthorizedHours(body.authorizedHours);
    if (!hours.ok) {
      return NextResponse.json({ error: hours.error }, { status: 400 });
    }
    const endVsStart = validateOptionalAuthorizationEndAgainstStart({
      startDate,
      endDate: end.value,
    });
    if (!endVsStart.ok) {
      return NextResponse.json({ error: endVsStart.error }, { status: 400 });
    }
    const result = await addAuthorizationToExistingClientFromReferral(admin, {
      referralClientId: body.clientId,
      existingClientId,
      actorUserId: actor,
      authorizationNumber: body.authorizationNumber,
      serviceId,
      startDate,
      endDate: end.value,
      authorizedHours: hours.value,
      notes: body.notes ?? null,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, authorizationId: result.authorizationId });
  }

  if (body.action === "restore") {
    if (!canCreateActivate) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = await restoreReferralFromDiscarded(admin, {
      clientId: body.clientId,
      actorUserId: actor,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, intakeStatus: result.intakeStatus });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
