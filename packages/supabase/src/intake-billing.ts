import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntakeQualifyingActivityCode } from "./client-billable";
import {
  contactLogDisplayText,
  fetchContactLogsWithSchemaFallback,
  listContactLogsForClientIds,
} from "./contact-logs-query";
import { createNotificationDigestBuffer, type NotificationDigestBuffer } from "./notify-digest";
import { notifyUser } from "./notify-user";
import {
  isAccountantRole,
  isAdminTierRole,
  isHospitalitySpecialistRole,
  isHrRole,
  normalizeRole,
} from "./roles";

export type IntakeBillingStatus = "scheduled" | "ready_to_bill" | "billed" | "paid";
export type IntakeReadyReason =
  | "contact_log"
  | "tse_phase"
  | "intake_stage"
  | "scheduled_time"
  | "manual";

export function canAccessIntakeBilling(role: string | null | undefined): boolean {
  const r = normalizeRole(role);
  return isAccountantRole(r) || isHrRole(r) || isAdminTierRole(r);
}

/** Mark billed / paid / ready — Accounts Specialist and Admin; HR is view-only. */
export function canManageIntakeBilling(role: string | null | undefined): boolean {
  const r = normalizeRole(role);
  return isAccountantRole(r) || isAdminTierRole(r);
}

export { isAccountantRole } from "./roles";

type BillingRow = {
  id: string;
  client_id: string;
  status: IntakeBillingStatus;
  scheduled_at: string | null;
};

async function loadBilling(
  admin: SupabaseClient,
  clientId: string
): Promise<BillingRow | null> {
  const { data, error } = await admin
    .from("intake_billings")
    .select("id, client_id, status, scheduled_at")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) {
    console.error("intake_billings load failed:", error.message);
    return null;
  }
  return (data as BillingRow | null) ?? null;
}

/** Referral-activated clients (any service), not only Traditional Supported Employment. */
export async function isReferralPipelineClient(
  admin: SupabaseClient,
  clientId: string
): Promise<boolean> {
  const { data: client } = await admin
    .from("clients")
    .select("referred_at, authorization_number")
    .eq("id", clientId)
    .maybeSingle();
  if (client?.referred_at) return true;
  if ((client?.authorization_number as string | null)?.trim()) return true;

  const { data: task } = await admin
    .from("hospitality_intake_tasks")
    .select("id")
    .eq("client_id", clientId)
    .maybeSingle();
  if (task?.id) return true;

  const billing = await loadBilling(admin, clientId);
  return Boolean(billing);
}

async function intakeOpsUserIdsExcludedFromBillingContact(admin: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await admin
    .from("profiles")
    .select("id")
    .in("role", ["hospitality_specialist", "hr"]);
  if (error) {
    console.error("intake ops ids load failed:", error.message);
    return new Set();
  }
  return new Set((data ?? []).map((row) => row.id as string));
}

/** True when an ES/supervisor (etc.) contact log exists — Hospitality/HR intake logs do not count. */
export async function hasNonHospitalityContactLog(
  admin: SupabaseClient,
  clientId: string
): Promise<boolean> {
  const { data: logs, error } = await admin
    .from("contact_logs")
    .select("logged_by")
    .eq("client_id", clientId)
    .limit(100);
  if (error) {
    console.error("contact_logs load for intake billing failed:", error.message);
    return false;
  }
  if (!logs?.length) return false;

  const intakeOpsIds = await intakeOpsUserIdsExcludedFromBillingContact(admin);
  return logs.some((row) => {
    const loggedBy = row.logged_by as string | null;
    if (!loggedBy) return true; // legacy rows without author — treat as casework
    return !intakeOpsIds.has(loggedBy);
  });
}

export type IntakeBillingReadyContactLog = {
  id: string;
  createdAt: string;
  body: string;
  loggedByUserId: string | null;
};

function isCaseworkContactLog(
  log: { logged_by: string | null },
  intakeOpsIds: Set<string>
): boolean {
  const loggedBy = log.logged_by;
  if (!loggedBy) return true;
  return !intakeOpsIds.has(loggedBy);
}

/** Earliest non-Hospitality/HR contact log for a client (optionally before a timestamp). */
export async function findFirstCaseworkContactLog(
  admin: SupabaseClient,
  clientId: string,
  opts?: { beforeOrAt?: string | null }
): Promise<IntakeBillingReadyContactLog | null> {
  const intakeOpsIds = await intakeOpsUserIdsExcludedFromBillingContact(admin);
  const logs = await listContactLogsForClientIds(admin, [clientId], {
    orderAscending: true,
    limit: 200,
  });
  const cutoff = opts?.beforeOrAt ? Date.parse(opts.beforeOrAt) : null;

  for (const log of logs) {
    if (cutoff != null && !Number.isNaN(cutoff)) {
      const t = Date.parse(log.created_at);
      if (!Number.isNaN(t) && t > cutoff) continue;
    }
    if (!isCaseworkContactLog(log, intakeOpsIds)) continue;
    const body = contactLogDisplayText(log);
    if (!body) continue;
    return {
      id: log.id,
      createdAt: log.created_at,
      body,
      loggedByUserId: log.logged_by,
    };
  }
  return null;
}

async function loadContactLogBillingContext(
  admin: SupabaseClient,
  logId: string
): Promise<IntakeBillingReadyContactLog | null> {
  type LogRow = {
    id: string;
    created_at: string;
    public_outcome: string | null;
    notes: string | null;
    outcome: string | null;
    logged_by: string | null;
  };
  const rows = await fetchContactLogsWithSchemaFallback<LogRow>(async (cols) => {
    const result = await admin.from("contact_logs").select(cols).eq("id", logId).limit(1);
    return {
      data: (result.data ?? null) as LogRow[] | null,
      error: result.error,
    };
  });
  const log = rows[0];
  if (!log?.id) return null;
  const body = contactLogDisplayText(log);
  if (!body) return null;
  return {
    id: log.id,
    createdAt: log.created_at,
    body,
    loggedByUserId: log.logged_by ?? null,
  };
}

/** Ready-to-bill rows: contact log that moved the client to ready (contact_log reason). */
export async function loadReadyContactLogsForIntakeBillings(
  admin: SupabaseClient,
  billings: Array<{
    client_id: string;
    ready_at: string | null;
    ready_reason: string | null;
    ready_contact_log_id: string | null;
  }>
): Promise<Map<string, IntakeBillingReadyContactLog>> {
  const out = new Map<string, IntakeBillingReadyContactLog>();
  const logIds = new Set<string>();

  for (const row of billings) {
    if (row.ready_reason !== "contact_log") continue;
    if (row.ready_contact_log_id) {
      logIds.add(row.ready_contact_log_id);
    }
  }

  const byLogId = new Map<string, IntakeBillingReadyContactLog>();
  await Promise.all(
    [...logIds].map(async (id) => {
      const ctx = await loadContactLogBillingContext(admin, id);
      if (ctx) byLogId.set(id, ctx);
    })
  );

  for (const row of billings) {
    if (row.ready_reason !== "contact_log") continue;
    const clientId = row.client_id;
    if (row.ready_contact_log_id) {
      const linked = byLogId.get(row.ready_contact_log_id);
      if (linked) {
        out.set(clientId, linked);
        continue;
      }
    }
    const inferred = await findFirstCaseworkContactLog(admin, clientId, {
      beforeOrAt: row.ready_at,
    });
    if (inferred) out.set(clientId, inferred);
  }

  return out;
}

async function clientLabel(admin: SupabaseClient, clientId: string): Promise<string> {
  const { data } = await admin
    .from("clients")
    .select("full_name, contact_email, user_id, profile_id")
    .eq("id", clientId)
    .maybeSingle();
  const roster = (data?.full_name as string | null)?.trim() || null;
  if (roster) return roster;

  const authId =
    ((data?.user_id as string | null) ?? (data?.profile_id as string | null)) || null;
  if (authId) {
    const { data: profile } = await admin
      .from("profiles")
      .select("full_name")
      .eq("id", authId)
      .maybeSingle();
    const profileName = (profile?.full_name as string | null)?.trim() || null;
    if (profileName) return profileName;
  }

  return (data?.contact_email as string | null)?.trim() || "Client";
}

async function loadIntakeBillingNotifyRecipientIds(admin: SupabaseClient): Promise<string[]> {
  const { data: recipients } = await admin
    .from("profiles")
    .select("id")
    .in("role", ["accountant", "admin", "super_admin", "operations_specialist"])
    .eq("is_active", true);

  const seen = new Set<string>();
  return (recipients ?? [])
    .map((row) => row.id as string)
    .filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

async function notifyIntakeReadyRecipients(
  admin: SupabaseClient,
  clientId: string,
  digest?: NotificationDigestBuffer
): Promise<void> {
  const label = await clientLabel(admin, clientId);
  const link_path = `/dashboard/intake-billing?client=${encodeURIComponent(clientId)}`;
  const payload = {
    app: "staff" as const,
    kind: "referral_intake_billing" as const,
    title: `Bill intake: ${label}`,
    body: "Intake is ready to bill. Bill the state for intake, then mark payment received.",
    link_path,
    metadata: { clientId },
  };

  const recipientIds = await loadIntakeBillingNotifyRecipientIds(admin);
  for (const userId of recipientIds) {
    const input = { userId, ...payload };
    if (digest) {
      digest.enqueue(input);
    } else {
      await notifyUser(admin, input);
    }
  }
}

export async function ensureScheduledIntakeBilling(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    hospitalityTaskId?: string | null;
    scheduledAt?: string | null;
    /** When true, overwrite scheduled_at even if already set (reschedule). */
    replaceScheduledAt?: boolean;
  }
): Promise<{ id: string } | { error: string }> {
  const existing = await loadBilling(admin, opts.clientId);
  const scheduledAt = (opts.scheduledAt ?? "").trim() || null;
  if (existing) {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (opts.hospitalityTaskId) patch.hospitality_task_id = opts.hospitalityTaskId;
    if (scheduledAt) {
      if (opts.replaceScheduledAt || !existing.scheduled_at) {
        patch.scheduled_at = scheduledAt;
      }
    }
    await admin.from("intake_billings").update(patch).eq("id", existing.id);
    return { id: existing.id };
  }

  const { data, error } = await admin
    .from("intake_billings")
    .insert({
      client_id: opts.clientId,
      hospitality_task_id: opts.hospitalityTaskId ?? null,
      status: "scheduled",
      scheduled_at: scheduledAt,
    })
    .select("id")
    .single();
  if (error || !data?.id) {
    return { error: error?.message ?? "Could not create intake billing" };
  }
  return { id: data.id as string };
}

export async function markIntakeReadyToBill(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    reason: IntakeReadyReason;
    /** When reason is contact_log, the log that triggered ready (optional — resolved if omitted). */
    contactLogId?: string | null;
  },
  notify?: { digest?: NotificationDigestBuffer }
): Promise<{ ready: boolean; already?: boolean; error?: string }> {
  let row = await loadBilling(admin, opts.clientId);
  if (!row) {
    const created = await ensureScheduledIntakeBilling(admin, { clientId: opts.clientId });
    if ("error" in created) return { ready: false, error: created.error };
    row = await loadBilling(admin, opts.clientId);
    if (!row) return { ready: false, error: "Could not load intake billing" };
  }

  if (row.status === "ready_to_bill" || row.status === "billed" || row.status === "paid") {
    return { ready: false, already: true };
  }

  const now = new Date().toISOString();
  let readyContactLogId: string | null = null;
  if (opts.reason === "contact_log") {
    if (opts.contactLogId) {
      readyContactLogId = opts.contactLogId;
    } else {
      const first = await findFirstCaseworkContactLog(admin, opts.clientId, { beforeOrAt: now });
      readyContactLogId = first?.id ?? null;
    }
  }

  const patch: Record<string, unknown> = {
    status: "ready_to_bill",
    ready_at: now,
    ready_reason: opts.reason,
    updated_at: now,
  };
  if (readyContactLogId) {
    patch.ready_contact_log_id = readyContactLogId;
  }

  let { error } = await admin
    .from("intake_billings")
    .update(patch)
    .eq("id", row.id)
    .eq("status", "scheduled");
  if (error && /ready_contact_log_id|schema cache/i.test(error.message)) {
    delete patch.ready_contact_log_id;
    const retry = await admin
      .from("intake_billings")
      .update(patch)
      .eq("id", row.id)
      .eq("status", "scheduled");
    error = retry.error;
  }
  if (error) return { ready: false, error: error.message };

  await admin
    .from("clients")
    .update({ intake_scheduling_needed: false })
    .eq("id", opts.clientId);

  await notifyIntakeReadyRecipients(admin, opts.clientId, notify?.digest);
  return { ready: true };
}

/** Intake meeting logged without client present — keep billing scheduled and reopen scheduling. */
export async function recordIntakeNoShowFromContactLog(
  admin: SupabaseClient,
  opts: { clientId: string; contactLogId: string }
): Promise<void> {
  const now = new Date().toISOString();
  let row = await loadBilling(admin, opts.clientId);
  if (!row) {
    await ensureScheduledIntakeBilling(admin, { clientId: opts.clientId });
    row = await loadBilling(admin, opts.clientId);
  }
  if (!row) return;

  const patch: Record<string, unknown> = {
    updated_at: now,
    no_show_contact_log_id: opts.contactLogId,
  };

  if (row.status === "ready_to_bill") {
    patch.status = "scheduled";
    patch.ready_at = null;
    patch.ready_reason = null;
    patch.ready_contact_log_id = null;
  }

  await admin.from("intake_billings").update(patch).eq("id", row.id);

  await admin
    .from("clients")
    .update({ intake_scheduling_needed: true })
    .eq("id", opts.clientId);
}

export async function revertIntakeBillingToScheduled(
  admin: SupabaseClient,
  clientId: string
): Promise<{ ok: true } | { error: string }> {
  const row = await loadBilling(admin, clientId);
  if (!row) return { error: "No intake billing record" };
  if (row.status !== "ready_to_bill") {
    return { error: "Only ready-to-bill intakes can be returned to scheduled" };
  }
  const now = new Date().toISOString();
  const { error } = await admin
    .from("intake_billings")
    .update({
      status: "scheduled",
      ready_at: null,
      ready_reason: null,
      ready_contact_log_id: null,
      updated_at: now,
    })
    .eq("id", row.id);
  if (error) return { error: error.message };
  await admin.from("clients").update({ intake_scheduling_needed: true }).eq("id", clientId);
  return { ok: true };
}

/**
 * After the first non-Hospitality contact log: mark Intake Billing ready for any
 * referral-pipeline client. Hospitality still schedules intakes; their check-ins /
 * contact logs do not trigger billing.
 */
export async function markIntakeReadyAfterContactLog(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    reason?: IntakeReadyReason;
    loggedByUserId?: string | null;
    contactLogId?: string | null;
    /** Activity code when contact included billable/intake time. */
    activityCode?: string | null;
    clientPresent?: boolean;
  }
): Promise<void> {
  if (opts.loggedByUserId) {
    const { data: profile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", opts.loggedByUserId)
      .maybeSingle();
    if (isHospitalitySpecialistRole(profile?.role as string | null)) return;
  }

  const eligible = await isReferralPipelineClient(admin, opts.clientId);
  if (!eligible) return;

  const code = opts.activityCode?.trim() ?? "";
  if (!code) return;

  if (isIntakeQualifyingActivityCode(code)) {
    if (opts.clientPresent !== true) {
      if (opts.contactLogId) {
        await recordIntakeNoShowFromContactLog(admin, {
          clientId: opts.clientId,
          contactLogId: opts.contactLogId,
        });
      }
      return;
    }
    await markIntakeReadyToBill(admin, {
      clientId: opts.clientId,
      reason: opts.reason ?? "contact_log",
      contactLogId: opts.contactLogId,
    });
  }
}

/** @deprecated Use markIntakeReadyAfterContactLog. */
export async function markIntakeReadyIfHospitalityComplete(
  admin: SupabaseClient,
  opts: { clientId: string; reason: IntakeReadyReason; loggedByUserId?: string | null }
): Promise<void> {
  await markIntakeReadyAfterContactLog(admin, opts);
}

/** When hospitality finishes after a casework contact already exists, flip scheduled → ready. */
export async function markIntakeReadyIfContactLogsExist(
  admin: SupabaseClient,
  opts: { clientId: string; reason?: IntakeReadyReason }
): Promise<void> {
  const qualifying = await findQualifyingIntakeContactLogForBilling(admin, opts.clientId);
  if (!qualifying) return;
  await markIntakeReadyToBill(admin, {
    clientId: opts.clientId,
    reason: opts.reason ?? "contact_log",
    contactLogId: qualifying.id,
  });
}

/** Earliest casework intake activity with client present (for billing backfill). */
export async function findQualifyingIntakeContactLogForBilling(
  admin: SupabaseClient,
  clientId: string
): Promise<{ id: string } | null> {
  const { data: logs, error } = await admin
    .from("contact_logs")
    .select("id, logged_by, created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error || !logs?.length) return null;

  const intakeOpsIds = await intakeOpsUserIdsExcludedFromBillingContact(admin);

  for (const log of logs) {
    if (!isCaseworkContactLog(log, intakeOpsIds)) continue;
    const logId = log.id as string;
    const { data: timeRows } = await admin
      .from("es_time_entries")
      .select("client_present, service_activity_types ( code )")
      .eq("linked_source_type", "contact_log")
      .eq("linked_source_id", logId)
      .limit(5);
    for (const row of timeRows ?? []) {
      const embed = row.service_activity_types as { code?: string } | { code?: string }[] | null;
      const activity = Array.isArray(embed) ? embed[0] : embed;
      const code = activity?.code ?? "";
      if (!isIntakeQualifyingActivityCode(code)) continue;
      if (row.client_present !== true) continue;
      return { id: logId };
    }
  }
  return null;
}

export async function markDueScheduledIntakeBillings(
  admin: SupabaseClient
): Promise<{ marked: number; backfilled: number; overdueNotified: number }> {
  // Do not auto-ready when appointment time passes — only casework contact logs do.
  const overdueNotified = await notifyOverdueIntakeMeetingsWithoutContact(admin);
  const backfilled = await backfillReadyIntakeBillingsFromContactLogs(admin);

  return {
    marked: 0,
    backfilled,
    overdueNotified,
  };
}

/**
 * After scheduled intake + 24h with no non-Hospitality contact log, notify
 * the client's supervisor and admins once per hospitality task.
 */
export async function notifyOverdueIntakeMeetingsWithoutContact(
  admin: SupabaseClient
): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: tasks, error } = await admin
    .from("hospitality_intake_tasks")
    .select("id, client_id, appointment_starts_at")
    .not("appointment_starts_at", "is", null)
    .lte("appointment_starts_at", cutoff)
    .limit(200);

  if (error) {
    console.error("overdue intake load failed:", error.message);
    return 0;
  }

  let notified = 0;
  const digest = createNotificationDigestBuffer();
  for (const task of tasks ?? []) {
    const taskId = task.id as string;
    const clientId = task.client_id as string;

    const { data: already } = await admin
      .from("intake_meeting_overdue_notifies")
      .select("id")
      .eq("hospitality_task_id", taskId)
      .maybeSingle();
    if (already?.id) continue;

    const billing = await loadBilling(admin, clientId);
    if (billing && billing.status !== "scheduled") continue;

    const hasCaseworkContact = await hasNonHospitalityContactLog(admin, clientId);
    if (hasCaseworkContact) continue;

    const label = await clientLabel(admin, clientId);
    const recipientIds = new Set<string>();

    const { data: client } = await admin
      .from("clients")
      .select("supervisor_user_id")
      .eq("id", clientId)
      .maybeSingle();
    const supervisorId = (client?.supervisor_user_id as string | null) ?? null;
    if (supervisorId) recipientIds.add(supervisorId);

    const { data: admins } = await admin
      .from("profiles")
      .select("id")
      .in("role", ["admin", "super_admin", "operations_specialist"])
      .eq("is_active", true);
    for (const row of admins ?? []) {
      recipientIds.add(row.id as string);
    }

    if (recipientIds.size === 0) continue;

    for (const userId of recipientIds) {
      digest.enqueue({
        userId,
        app: "staff",
        kind: "intake_meeting_overdue",
        title: `Intake follow-up needed: ${label}`,
        body: "Scheduled intake was more than 24 hours ago with no casework contact log yet.",
        link_path: `/dashboard/clients/${clientId}`,
        metadata: { clientId, hospitality_task_id: taskId },
      });
    }

    const { error: insertErr } = await admin.from("intake_meeting_overdue_notifies").insert({
      hospitality_task_id: taskId,
      client_id: clientId,
    });
    if (insertErr && insertErr.code !== "23505") {
      console.error("intake_meeting_overdue_notifies insert failed:", insertErr.message);
      continue;
    }
    notified += 1;
  }

  await digest.flush(admin);
  return notified;
}

/**
 * Backfill unbilled referral clients who already have a non-Hospitality contact log.
 * Skips billed/paid (and already ready). Used by cron after due scheduled rows.
 */
export async function backfillReadyIntakeBillingsFromContactLogs(
  admin: SupabaseClient
): Promise<number> {
  const { data: referred, error } = await admin
    .from("clients")
    .select("id")
    .not("referred_at", "is", null)
    .is("archived_at", null)
    .order("referred_at", { ascending: false })
    .limit(500);

  if (error) {
    console.error("intake billing referral backfill failed:", error.message);
    return 0;
  }

  let marked = 0;
  const digest = createNotificationDigestBuffer();
  for (const row of referred ?? []) {
    const clientId = row.id as string;
    const billing = await loadBilling(admin, clientId);
    if (billing?.status === "billed" || billing?.status === "paid") continue;
    if (billing?.status === "ready_to_bill") continue;

    const qualifying = await findQualifyingIntakeContactLogForBilling(admin, clientId);
    if (!qualifying) continue;

    const result = await markIntakeReadyToBill(
      admin,
      {
        clientId,
        reason: "contact_log",
        contactLogId: qualifying.id,
      },
      { digest }
    );
    if (result.ready) marked += 1;
  }

  await digest.flush(admin);
  return marked;
}

export async function updateIntakeBillingStatus(
  admin: SupabaseClient,
  opts: {
    billingId: string;
    action: "billed" | "paid" | "ready" | "revert_scheduled";
    actorUserId: string;
  }
): Promise<{ ok: true } | { error: string }> {
  const { data: row, error: loadErr } = await admin
    .from("intake_billings")
    .select("id, status")
    .eq("id", opts.billingId)
    .maybeSingle();
  if (loadErr || !row) return { error: loadErr?.message ?? "Billing record not found" };

  const now = new Date().toISOString();
  if (opts.action === "revert_scheduled") {
    const { data: full } = await admin
      .from("intake_billings")
      .select("client_id")
      .eq("id", opts.billingId)
      .maybeSingle();
    if (!full?.client_id) return { error: "Client missing" };
    const reverted = await revertIntakeBillingToScheduled(admin, full.client_id as string);
    if ("error" in reverted) return { error: reverted.error };
    return { ok: true };
  }

  if (opts.action === "ready") {
    if (row.status !== "scheduled") return { error: "Only scheduled intakes can be marked ready" };
    const { data: full } = await admin
      .from("intake_billings")
      .select("client_id")
      .eq("id", opts.billingId)
      .maybeSingle();
    if (!full?.client_id) return { error: "Client missing" };
    const result = await markIntakeReadyToBill(admin, {
      clientId: full.client_id as string,
      reason: "manual",
    });
    if (result.error) return { error: result.error };
    return { ok: true };
  }

  if (opts.action === "billed") {
    if (row.status !== "ready_to_bill") return { error: "Mark ready-to-bill items as billed" };
    const { error } = await admin
      .from("intake_billings")
      .update({
        status: "billed",
        billed_at: now,
        billed_by: opts.actorUserId,
        updated_at: now,
      })
      .eq("id", opts.billingId);
    if (error) return { error: error.message };
    return { ok: true };
  }

  if (row.status !== "billed") return { error: "Mark billed items as paid" };
  const { error } = await admin
    .from("intake_billings")
    .update({
      status: "paid",
      paid_at: now,
      paid_by: opts.actorUserId,
      updated_at: now,
    })
    .eq("id", opts.billingId);
  if (error) return { error: error.message };
  return { ok: true };
}
