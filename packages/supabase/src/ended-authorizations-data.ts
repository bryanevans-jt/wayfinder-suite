/**
 * Load Ended / Expiring Soon authorization rows for the staff page + PDF export.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { sumAuthorizationBilledHoursFromEntries } from "./authorization-billed-hours";
import {
  collectSameServiceClientIdsForTotalHours,
  daysBetweenYmd,
  endedAuthorizationBilledHoursWindow,
  ENDED_AUTHORIZATIONS_TOTAL_HOURS_SERVED_FLOOR_YMD,
  filterEndedAuthorizationCandidates,
  isEndedAuthorizationHideActive,
  sumTotalHoursServedMinutesFromEntries,
  type EndedAuthorizationTab,
  type TotalHoursServedClientLink,
} from "./ended-authorizations";
import { fetchAllPostgrestRows, fetchAllPostgrestRowsByIn } from "./postgrest-fetch-all";
import { loadPriorClientIdMap } from "./prior-enrollment-link";
import { isMissingSchemaError } from "./schema-fallback";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "./staff-time-clock-shared";

export type EndedAuthorizationRow = {
  authorizationId: string;
  clientId: string;
  clientName: string;
  serviceId: string | null;
  serviceName: string | null;
  authorizationNumber: string | null;
  startDate: string;
  endDate: string;
  daysSinceEnded: number | null;
  daysUntilEnding: number | null;
  approvedHours: number | null;
  billedHours: number;
  remainingHours: number | null;
  /** Exact billable minutes since 2026-10-01 (client + same-service linked). */
  totalHoursServedMinutes: number;
  specialistUserId: string | null;
  specialistName: string | null;
  officeId: string | null;
  officeName: string | null;
  counselorId: string | null;
  counselorName: string | null;
  counselorEmail: string | null;
  hidden: boolean;
  renewalRequested: boolean;
  renewalRequestedAt: string | null;
  renewalRequestedByName: string | null;
};

export type EndedAuthorizationsPayload = {
  tab: EndedAuthorizationTab;
  todayYmd: string;
  rows: EndedAuthorizationRow[];
  tablesAvailable: boolean;
};

type AuthDbRow = {
  id: string;
  client_id: string;
  authorization_number: string | null;
  service_id: string | null;
  start_date: string;
  end_date: string | null;
  authorized_hours: number | null;
  created_at: string | null;
};

type ClientDbRow = {
  id: string;
  full_name: string | null;
  contact_email: string | null;
  office_id: string | null;
  counselor_id: string | null;
  archived_at: string | null;
  intake_status: string | null;
  is_demo: boolean | null;
  prior_client_id: string | null;
  participant_id: string | null;
  current_service_id: string | null;
};

function clientDisplay(c: ClientDbRow): string {
  const name = (c.full_name ?? "").trim();
  if (name) return name;
  const email = (c.contact_email ?? "").trim();
  if (email) return email;
  return c.id;
}

/** profiles has no email column — select only columns that exist. */
export const ENDED_AUTHORIZATIONS_STAFF_PROFILE_SELECT = "id, full_name";

export function staffNameFromProfileRow(
  row: { full_name?: string | null },
  fallback = "Staff"
): string {
  return (row.full_name ?? "").trim() || fallback;
}

export async function loadEndedAuthorizations(
  admin: SupabaseClient,
  opts: {
    tab: EndedAuthorizationTab;
    todayYmd?: string;
    includeHidden?: boolean;
    nameByStaffId?: Map<string, string>;
  }
): Promise<EndedAuthorizationsPayload> {
  const todayYmd =
    opts.todayYmd ?? localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);

  let authRows: AuthDbRow[] = [];
  try {
    authRows = (await fetchAllPostgrestRows<AuthDbRow & Record<string, unknown>>(
      admin,
      "client_authorizations",
      "id, client_id, authorization_number, service_id, start_date, end_date, authorized_hours, created_at",
      {
        order: [
          { column: "end_date", ascending: false },
          { column: "start_date", ascending: false },
        ],
      }
    )) as AuthDbRow[];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isMissingSchemaError(message)) {
      return { tab: opts.tab, todayYmd, rows: [], tablesAvailable: false };
    }
    throw err;
  }

  const candidates = authRows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    startDate: r.start_date,
    endDate: r.end_date,
    createdAt: r.created_at,
    serviceId: r.service_id,
  }));

  const filtered = filterEndedAuthorizationCandidates(candidates, {
    tab: opts.tab,
    todayYmd,
  });
  if (filtered.length === 0) {
    return { tab: opts.tab, todayYmd, rows: [], tablesAvailable: true };
  }

  const clientIds = [...new Set(filtered.map((r) => r.clientId))];
  const clients = await fetchAllPostgrestRowsByIn<ClientDbRow>(
    admin,
    "clients",
    "id, full_name, contact_email, office_id, counselor_id, archived_at, intake_status, is_demo, prior_client_id, participant_id, current_service_id",
    "id",
    clientIds,
    { order: { column: "id", ascending: true } }
  );

  const eligibleClients = new Map<string, ClientDbRow>();
  for (const c of clients) {
    if (c.is_demo === true) continue;
    if ((c.intake_status ?? "").trim().toLowerCase() === "discarded") continue;
    if (c.archived_at) continue;
    eligibleClients.set(c.id, c);
  }

  const visibleAuths = filtered.filter((a) => eligibleClients.has(a.clientId));
  if (visibleAuths.length === 0) {
    return { tab: opts.tab, todayYmd, rows: [], tablesAvailable: true };
  }

  const authIds = visibleAuths.map((a) => a.id);
  const visibleClientIds = [...new Set(visibleAuths.map((a) => a.clientId))];

  const [
    services,
    offices,
    counselors,
    assignments,
    hides,
    renewals,
  ] = await Promise.all([
    fetchAllPostgrestRowsByIn<{ id: string; name: string | null }>(
      admin,
      "services",
      "id, name",
      "id",
      [
        ...new Set(
          visibleAuths
            .map((a) => a.serviceId)
            .filter((id): id is string => Boolean(id))
        ),
      ],
      { order: { column: "id", ascending: true } }
    ).catch(() => [] as { id: string; name: string | null }[]),
    fetchAllPostgrestRowsByIn<{ id: string; name: string | null }>(
      admin,
      "offices",
      "id, name",
      "id",
      [
        ...new Set(
          [...eligibleClients.values()]
            .map((c) => c.office_id)
            .filter((id): id is string => Boolean(id))
        ),
      ],
      { order: { column: "id", ascending: true } }
    ).catch(() => [] as { id: string; name: string | null }[]),
    fetchAllPostgrestRowsByIn<{
      id: string;
      full_name: string | null;
      contact_email: string | null;
    }>(
      admin,
      "counselors",
      "id, full_name, contact_email",
      "id",
      [
        ...new Set(
          [...eligibleClients.values()]
            .map((c) => c.counselor_id)
            .filter((id): id is string => Boolean(id))
        ),
      ],
      { order: { column: "id", ascending: true } }
    ).catch(() => [] as { id: string; full_name: string | null; contact_email: string | null }[]),
    fetchAllPostgrestRowsByIn<{ client_id: string; es_user_id: string }>(
      admin,
      "es_client_assignments",
      "client_id, es_user_id",
      "client_id",
      visibleClientIds,
      { order: { column: "client_id", ascending: true } }
    ).catch(() => [] as { client_id: string; es_user_id: string }[]),
    admin
      .from("ended_authorization_view_hides")
      .select("client_id, hidden_authorization_id")
      .in("client_id", visibleClientIds)
      .then((res) => {
        if (res.error) {
          if (isMissingSchemaError(res.error.message)) return [];
          throw new Error(res.error.message);
        }
        return (res.data ?? []) as {
          client_id: string;
          hidden_authorization_id: string;
        }[];
      }),
    admin
      .from("authorization_renewal_requests")
      .select("authorization_id, requested_by, requested_at")
      .in("authorization_id", authIds)
      .then((res) => {
        if (res.error) {
          if (isMissingSchemaError(res.error.message)) return [];
          throw new Error(res.error.message);
        }
        return (res.data ?? []) as {
          authorization_id: string;
          requested_by: string | null;
          requested_at: string;
        }[];
      }),
  ]);

  const serviceNameById = new Map(services.map((s) => [s.id, s.name]));
  const officeNameById = new Map(offices.map((o) => [o.id, o.name]));
  const counselorById = new Map(counselors.map((c) => [c.id, c]));
  const specialistByClient = new Map<string, string>();
  for (const link of assignments) {
    if (!specialistByClient.has(link.client_id)) {
      specialistByClient.set(link.client_id, link.es_user_id);
    }
  }

  const hideByClient = new Map(
    hides.map((h) => [h.client_id, h.hidden_authorization_id] as const)
  );
  const renewalByAuth = new Map(
    renewals.map((r) => [r.authorization_id, r] as const)
  );

  const staffIds = [
    ...new Set(
      [
        ...specialistByClient.values(),
        ...renewals.map((r) => r.requested_by).filter((id): id is string => Boolean(id)),
      ].filter(Boolean)
    ),
  ];

  let nameByStaffId = opts.nameByStaffId ?? new Map<string, string>();
  if (!opts.nameByStaffId && staffIds.length > 0) {
    const { data: profiles, error: profileErr } = await admin
      .from("profiles")
      .select(ENDED_AUTHORIZATIONS_STAFF_PROFILE_SELECT)
      .in("id", staffIds);
    if (profileErr) {
      console.error(
        "loadEndedAuthorizations: profiles name lookup failed:",
        profileErr.message
      );
    } else {
      nameByStaffId = new Map(
        (profiles ?? []).map((p) => [
          p.id as string,
          staffNameFromProfileRow(p as { full_name?: string | null }),
        ])
      );
    }
  }

  const authById = new Map(authRows.map((r) => [r.id, r]));

  // Batch billed hours per distinct window.
  type TimeEntry = {
    client_id: string;
    duration_minutes: number;
    status: string | null;
    service_activity_types:
      | { code?: string | null; counts_toward_client_billable?: boolean | null }
      | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
      | null;
  };

  const billedByAuthId = new Map<string, number>();
  const needsBilled = visibleAuths
    .map((a) => {
      const window = endedAuthorizationBilledHoursWindow({
        authorizationStartYmd: a.startDate,
        authorizationEndYmd: a.endDate,
      });
      return window ? { authId: a.id, clientId: a.clientId, window } : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  if (needsBilled.length > 0) {
    const billClientIds = [...new Set(needsBilled.map((n) => n.clientId))];
    const minStart = needsBilled
      .map((n) => n.window.startYmd)
      .sort()[0]!;
    const maxEnd = needsBilled
      .map((n) => n.window.endYmd)
      .sort()
      .at(-1)!;

    const timeEntries = await fetchAllPostgrestRowsByIn<TimeEntry>(
      admin,
      "es_time_entries",
      "client_id, duration_minutes, status, service_date, service_activity_types ( code, counts_toward_client_billable )",
      "client_id",
      billClientIds,
      {
        order: { column: "id", ascending: true },
        applyFilters: (query) =>
          query
            .gte("service_date", minStart)
            .lte("service_date", maxEnd)
            .neq("status", "rejected"),
      }
    ).catch(() => [] as (TimeEntry & { service_date?: string })[]);

    const entriesByClient = new Map<string, Array<TimeEntry & { service_date: string }>>();
    for (const raw of timeEntries as Array<TimeEntry & { service_date: string }>) {
      const list = entriesByClient.get(raw.client_id) ?? [];
      list.push(raw);
      entriesByClient.set(raw.client_id, list);
    }

    for (const item of needsBilled) {
      const entries = (entriesByClient.get(item.clientId) ?? []).filter(
        (e) =>
          e.service_date >= item.window.startYmd && e.service_date <= item.window.endYmd
      );
      billedByAuthId.set(item.authId, sumAuthorizationBilledHoursFromEntries(entries));
    }
  }

  // Total Hours Served: client + same-service linked records, service_date >= 2026-10-01.
  // Do not filter by service_episode_id; include allowance + out-of-auth / exception hours.
  const totalHoursByAuthId = new Map<string, number>();
  {
    type HoursClientMeta = ClientDbRow & {
      prior_client_id: string | null;
      participant_id: string | null;
      current_service_id: string | null;
    };

    const clientsById = new Map<string, TotalHoursServedClientLink>();
    for (const c of eligibleClients.values()) {
      clientsById.set(c.id, {
        priorClientId: c.prior_client_id ?? null,
        participantId: c.participant_id ?? null,
        currentServiceId: c.current_service_id ?? null,
      });
    }

    // Expand prior_client_id chains so we can evaluate same-service links.
    const priorMap = await loadPriorClientIdMap(admin, visibleClientIds).catch(
      () => ({} as Record<string, string | null>)
    );
    const priorIds = Object.keys(priorMap).filter((id) => !clientsById.has(id));
    if (priorIds.length > 0) {
      const priorClients = await fetchAllPostgrestRowsByIn<HoursClientMeta>(
        admin,
        "clients",
        "id, prior_client_id, participant_id, current_service_id",
        "id",
        priorIds,
        { order: { column: "id", ascending: true } }
      ).catch(() => [] as HoursClientMeta[]);
      for (const c of priorClients) {
        clientsById.set(c.id, {
          priorClientId: c.prior_client_id ?? priorMap[c.id] ?? null,
          participantId: c.participant_id ?? null,
          currentServiceId: c.current_service_id ?? null,
        });
      }
    }
    for (const [id, prior] of Object.entries(priorMap)) {
      const existing = clientsById.get(id);
      if (existing && !existing.priorClientId && prior) {
        clientsById.set(id, { ...existing, priorClientId: prior });
      } else if (!existing) {
        clientsById.set(id, {
          priorClientId: prior,
          participantId: null,
          currentServiceId: null,
        });
      }
    }

    const participantIds = [
      ...new Set(
        [...clientsById.values()]
          .map((c) => (c.participantId ?? "").trim())
          .filter(Boolean)
      ),
    ];
    const clientIdsByParticipantId = new Map<string, string[]>();
    if (participantIds.length > 0) {
      const siblings = await fetchAllPostgrestRowsByIn<{
        id: string;
        prior_client_id: string | null;
        participant_id: string | null;
        current_service_id: string | null;
      }>(
        admin,
        "clients",
        "id, prior_client_id, participant_id, current_service_id",
        "participant_id",
        participantIds,
        { order: { column: "id", ascending: true } }
      ).catch(() => [] as Array<{
        id: string;
        prior_client_id: string | null;
        participant_id: string | null;
        current_service_id: string | null;
      }>);
      for (const c of siblings) {
        clientsById.set(c.id, {
          priorClientId: c.prior_client_id ?? null,
          participantId: c.participant_id ?? null,
          currentServiceId: c.current_service_id ?? null,
        });
        const pid = (c.participant_id ?? "").trim();
        if (!pid) continue;
        const list = clientIdsByParticipantId.get(pid) ?? [];
        list.push(c.id);
        clientIdsByParticipantId.set(pid, list);
      }
    }

    const clientIdsForHoursByAuth = new Map<string, string[]>();
    const allHoursClientIds = new Set<string>();
    for (const candidate of visibleAuths) {
      const ids = collectSameServiceClientIdsForTotalHours({
        rootClientId: candidate.clientId,
        serviceId: candidate.serviceId,
        clientsById,
        clientIdsByParticipantId,
      });
      clientIdsForHoursByAuth.set(candidate.id, ids);
      for (const id of ids) allHoursClientIds.add(id);
    }

    type TotalHoursEntry = {
      client_id: string;
      duration_minutes: number;
      status: string | null;
      service_date: string;
      flags: Record<string, boolean> | null;
      service_activity_types:
        | { code?: string | null; counts_toward_client_billable?: boolean | null }
        | { code?: string | null; counts_toward_client_billable?: boolean | null }[]
        | null;
    };

    const hoursEntriesByClient = new Map<string, TotalHoursEntry[]>();
    if (allHoursClientIds.size > 0) {
      const hoursEntries = await fetchAllPostgrestRowsByIn<TotalHoursEntry>(
        admin,
        "es_time_entries",
        "client_id, duration_minutes, status, service_date, flags, service_activity_types ( code, counts_toward_client_billable )",
        "client_id",
        [...allHoursClientIds],
        {
          order: { column: "id", ascending: true },
          applyFilters: (query) =>
            query
              .gte("service_date", ENDED_AUTHORIZATIONS_TOTAL_HOURS_SERVED_FLOOR_YMD)
              .neq("status", "rejected"),
        }
      ).catch(() => [] as TotalHoursEntry[]);

      for (const entry of hoursEntries) {
        const list = hoursEntriesByClient.get(entry.client_id) ?? [];
        list.push(entry);
        hoursEntriesByClient.set(entry.client_id, list);
      }
    }

    for (const candidate of visibleAuths) {
      const ids = clientIdsForHoursByAuth.get(candidate.id) ?? [candidate.clientId];
      const merged: TotalHoursEntry[] = [];
      for (const id of ids) {
        merged.push(...(hoursEntriesByClient.get(id) ?? []));
      }
      totalHoursByAuthId.set(
        candidate.id,
        sumTotalHoursServedMinutesFromEntries(merged)
      );
    }
  }

  const includeHidden = opts.includeHidden === true;
  const rows: EndedAuthorizationRow[] = [];

  for (const candidate of visibleAuths) {
    const auth = authById.get(candidate.id);
    if (!auth || !auth.end_date) continue;
    const client = eligibleClients.get(candidate.clientId);
    if (!client) continue;

    const hiddenAuthId = hideByClient.get(candidate.clientId) ?? null;
    const hidden = isEndedAuthorizationHideActive({
      hiddenAuthorizationId: hiddenAuthId,
      currentAuthorizationId: candidate.id,
    });
    if (hidden && !includeHidden) continue;

    const renewal = renewalByAuth.get(candidate.id);
    const approved =
      auth.authorized_hours == null ? null : Number(auth.authorized_hours);
    const billed = billedByAuthId.get(candidate.id) ?? 0;
    const remaining =
      approved == null ? null : Math.round((approved - billed) * 2) / 2;
    const specialistUserId = specialistByClient.get(candidate.clientId) ?? null;
    const counselor = client.counselor_id
      ? counselorById.get(client.counselor_id)
      : null;

    const end = auth.end_date.slice(0, 10);
    rows.push({
      authorizationId: candidate.id,
      clientId: candidate.clientId,
      clientName: clientDisplay(client),
      serviceId: auth.service_id,
      serviceName: auth.service_id
        ? (serviceNameById.get(auth.service_id) ?? null)
        : null,
      authorizationNumber: auth.authorization_number,
      startDate: auth.start_date.slice(0, 10),
      endDate: end,
      daysSinceEnded:
        opts.tab === "ended" ? daysBetweenYmd(end, todayYmd) : null,
      daysUntilEnding:
        opts.tab === "expiring" ? daysBetweenYmd(todayYmd, end) : null,
      approvedHours: approved,
      billedHours: billed,
      remainingHours: remaining,
      totalHoursServedMinutes: totalHoursByAuthId.get(candidate.id) ?? 0,
      specialistUserId,
      specialistName: specialistUserId
        ? (nameByStaffId.get(specialistUserId) ?? "Specialist")
        : null,
      officeId: client.office_id,
      officeName: client.office_id
        ? (officeNameById.get(client.office_id) ?? null)
        : null,
      counselorId: client.counselor_id,
      counselorName: counselor?.full_name ?? null,
      counselorEmail: counselor?.contact_email ?? null,
      hidden,
      renewalRequested: Boolean(renewal),
      renewalRequestedAt: renewal?.requested_at ?? null,
      renewalRequestedByName: renewal?.requested_by
        ? (nameByStaffId.get(renewal.requested_by) ?? "Staff")
        : null,
    });
  }

  rows.sort((a, b) => {
    const endCmp = b.endDate.localeCompare(a.endDate);
    if (endCmp !== 0) return endCmp;
    return a.clientName.localeCompare(b.clientName);
  });

  return { tab: opts.tab, todayYmd, rows, tablesAvailable: true };
}
