import type { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import {
  ensureClientDefaultSupervisor,
} from "@wayfinder/supabase/default-client-supervisor";
import { recordEsAssignmentChangedEvent } from "@wayfinder/supabase/es-assignment-audit";
import { recordEsClientAssignmentEvent } from "@wayfinder/supabase/es-client-assignment-events";
import { getSupabaseUrl, resolveAuthUserIdByEmail } from "@wayfinder/supabase";
import {
  COUNSELOR_NO_REFERRAL_EMAIL_MESSAGE,
  evaluateCounselorPortalLoginGate,
} from "@wayfinder/supabase";
import { canAssignAsClientSupervisor } from "@wayfinder/supabase/roles";
import { findExactNormalizedCounselor } from "@wayfinder/supabase/counselor-dedupe";
import { counselorLoginNotRegisteredMessage } from "@wayfinder/supabase/error-log";

type AdminClient = ReturnType<typeof createServiceRoleClient>;

export async function assertStaffUserEditable(
  admin: AdminClient,
  userId: string
): Promise<{ error: string; status: number } | null> {
  const { data: protectedRow } = await admin
    .from("system_protected_profiles")
    .select("profile_id")
    .eq("profile_id", userId)
    .maybeSingle();

  if (protectedRow) {
    return { error: "Protected account cannot be modified", status: 403 };
  }
  return null;
}

export async function findAuthUserIdByEmail(
  admin: AdminClient,
  email: string
): Promise<string | null> {
  return resolveAuthUserIdByEmail(admin, email);
}

/**
 * Auth users created via dashboard invite (or legacy flows) may sit unconfirmed with no
 * invite email clicked. Wayfinder sends magic links instead — confirm the email server-side
 * so OTP / token_hash sign-in is not rejected.
 */
export async function ensureAuthUserConfirmedForLogin(
  admin: AdminClient,
  userId: string
): Promise<void> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data.user?.id) {
    return;
  }
  if (data.user.email_confirmed_at) {
    return;
  }
  const { error: updateErr } = await admin.auth.admin.updateUserById(userId, {
    email_confirm: true,
  });
  if (updateErr) {
    console.error("ensureAuthUserConfirmedForLogin:", updateErr.message);
  }
}

export function staffAppOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_STAFF_APP_URL ?? "http://localhost:3000";
  return raw.replace(/\/$/, "");
}

export function staffInviteRedirectUrl(): string {
  return `${staffAppOrigin()}/auth/callback`;
}

/** Landing page for magic-link emails (avoids mail-scanner OTP prefetch). */
export function staffMagicLinkConfirmUrl(): string {
  return `${staffAppOrigin()}/auth/confirm`;
}

export async function inviteStaffAuthUser(
  admin: AdminClient,
  email: string,
  metadata?: { full_name?: string }
): Promise<string> {
  const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: staffInviteRedirectUrl(),
    data: metadata,
  });
  if (inviteErr || !invited.user) {
    throw new Error(inviteErr?.message ?? "Could not invite user");
  }
  return invited.user.id;
}

export async function createStaffAuthUserSilently(
  admin: AdminClient,
  email: string,
  metadata?: { full_name?: string }
): Promise<string> {
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: email.trim().toLowerCase(),
    email_confirm: true,
    user_metadata: metadata,
  });
  if (createErr || !created.user) {
    const msg = createErr?.message ?? "Could not create user";
    if (/already|registered|exists/i.test(msg)) {
      throw new Error("Email already registered");
    }
    throw new Error(msg);
  }
  return created.user.id;
}

export async function provisionStaffAuthUser(
  admin: AdminClient,
  email: string,
  metadata: { full_name?: string } | undefined,
  options: { sendInvite: boolean }
): Promise<string> {
  if (options.sendInvite) {
    return inviteStaffAuthUser(admin, email, metadata);
  }
  return createStaffAuthUserSilently(admin, email, metadata);
}

/** Sends a Wayfinder Pro magic-link email through Supabase (for silent or resend flows). */
export async function sendStaffLoginEmail(admin: AdminClient, email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    throw new Error("Email is required");
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
  }

  const userId = await findAuthUserIdByEmail(admin, normalized);
  if (!userId) {
    throw new Error("No Wayfinder login exists for that email yet");
  }

  await ensureAuthUserConfirmedForLogin(admin, userId);

  const res = await fetch(`${getSupabaseUrl()}/auth/v1/otp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({
      email: normalized,
      options: {
        emailRedirectTo: staffMagicLinkConfirmUrl(),
        shouldCreateUser: false,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(body || "Could not send login email");
  }
}

export async function upsertStaffProfile(
  admin: AdminClient,
  userId: string,
  fields: {
    role: string;
    full_name?: string;
    is_active?: boolean;
    staff_removed_at?: string | null;
  }
): Promise<void> {
  const row: Record<string, unknown> = {
    id: userId,
    role: fields.role,
    is_active: fields.is_active ?? true,
  };
  if (fields.full_name !== undefined) {
    row.full_name = fields.full_name;
  }
  if (fields.staff_removed_at !== undefined) {
    row.staff_removed_at = fields.staff_removed_at;
  }

  const { error: upsertErr } = await admin.from("profiles").upsert(row, { onConflict: "id" });

  if (upsertErr) {
    const patch = { ...row };
    delete patch.id;
    const { data: updated, error: updateErr } = await admin
      .from("profiles")
      .update(patch)
      .eq("id", userId)
      .select("id")
      .maybeSingle();

    if (updateErr) {
      throw new Error(updateErr.message);
    }

    if (!updated) {
      const { error: insertErr } = await admin.from("profiles").insert(row);
      if (insertErr) {
        throw new Error(insertErr.message);
      }
    }
  }

  if (fields.full_name !== undefined) {
    await admin.auth.admin.updateUserById(userId, {
      user_metadata: { full_name: fields.full_name },
    });
  }
}

export async function replaceStaffOfficeAssignments(
  admin: AdminClient,
  userId: string,
  officeIds: string[]
): Promise<void> {
  const { loadAssignableOfficeIds } = await import("@/lib/staff-office-cleanup");
  const assignable = await loadAssignableOfficeIds(admin);

  const { error: clearErr } = await admin
    .from("staff_office_assignments")
    .delete()
    .eq("user_id", userId);
  if (clearErr) throw new Error(clearErr.message);

  const unique = [...new Set(officeIds.filter(Boolean))].filter((id) => assignable.has(id));
  if (unique.length === 0) return;

  const { error: insertErr } = await admin.from("staff_office_assignments").insert(
    unique.map((office_id) => ({
      user_id: userId,
      office_id,
    }))
  );
  if (insertErr) throw new Error(insertErr.message);
}

type CounselorLoginRow = {
  id: string;
  full_name: string;
  contact_email: string | null;
  user_id: string | null;
  office_id: string | null;
};

const COUNSELOR_LOGIN_SELECT = "id, full_name, contact_email, user_id, office_id";

async function listCounselorsByContactEmail(
  admin: AdminClient,
  normalizedEmail: string
): Promise<CounselorLoginRow[]> {
  const { data: rows, error } = await admin
    .from("counselors")
    .select(COUNSELOR_LOGIN_SELECT)
    .ilike("contact_email", normalizedEmail);

  if (error) {
    throw new Error(error.message);
  }

  return (rows ?? [])
    .filter(
      (row) => (row.contact_email as string | null)?.trim().toLowerCase() === normalizedEmail
    )
    .map((row) => ({
      id: row.id as string,
      full_name: row.full_name as string,
      contact_email: (row.contact_email as string | null) ?? null,
      user_id: (row.user_id as string | null) ?? null,
      office_id: (row.office_id as string | null) ?? null,
    }));
}

async function pickCounselorWithActiveOffice(
  admin: AdminClient,
  candidates: CounselorLoginRow[]
): Promise<CounselorLoginRow | undefined> {
  if (candidates.length === 0) return undefined;

  for (const row of candidates) {
    const gate = await evaluateCounselorPortalLoginGate(admin, row.id);
    if (gate.allowed) return row;
  }

  return [...candidates].sort((a, b) => {
    const aOffice = a.office_id ? 1 : 0;
    const bOffice = b.office_id ? 1 : 0;
    if (aOffice !== bOffice) return bOffice - aOffice;
    const aLogin = a.user_id ? 1 : 0;
    const bLogin = b.user_id ? 1 : 0;
    return bLogin - aLogin;
  })[0];
}

/**
 * Referrals may create one counselor row (email) while Portal assigns another (office).
 * Prefer the row that can actually sign in (active office, e.g. Valdosta).
 */
async function reconcileDuplicateCounselorForLogin(
  admin: AdminClient,
  emailRow: CounselorLoginRow,
  normalizedEmail: string
): Promise<CounselorLoginRow> {
  const emailGate = await evaluateCounselorPortalLoginGate(admin, emailRow.id);
  if (emailGate.allowed) {
    return emailRow;
  }

  const dupes = await findExactNormalizedCounselor(admin, emailRow.full_name);
  for (const other of dupes) {
    if (other.id === emailRow.id) continue;
    const gate = await evaluateCounselorPortalLoginGate(admin, other.id);
    if (!gate.allowed) continue;

    const otherEmail = (other.contact_email ?? "").trim().toLowerCase();
    if (!otherEmail) {
      await admin.from("counselors").update({ contact_email: normalizedEmail }).eq("id", other.id);
    }

    return {
      id: other.id,
      full_name: other.full_name,
      contact_email: otherEmail || normalizedEmail,
      user_id: other.user_id,
      office_id: other.office_id,
    };
  }

  return emailRow;
}

async function findCounselorForLoginEmail(
  admin: AdminClient,
  normalizedEmail: string
): Promise<CounselorLoginRow | undefined> {
  const byEmail = await listCounselorsByContactEmail(admin, normalizedEmail);

  if (byEmail.length > 0) {
    const reconciled = await Promise.all(
      byEmail.map((row) => reconcileDuplicateCounselorForLogin(admin, row, normalizedEmail))
    );
    const unique = new Map(reconciled.map((row) => [row.id, row]));
    return pickCounselorWithActiveOffice(admin, [...unique.values()]);
  }

  const authUserId = await resolveAuthUserIdByEmail(admin, normalizedEmail);
  if (!authUserId) {
    return undefined;
  }

  const { data: byUserId } = await admin
    .from("counselors")
    .select(COUNSELOR_LOGIN_SELECT)
    .eq("user_id", authUserId)
    .maybeSingle();

  if (!byUserId?.id) {
    return undefined;
  }

  const row: CounselorLoginRow = {
    id: byUserId.id as string,
    full_name: byUserId.full_name as string,
    contact_email: (byUserId.contact_email as string | null) ?? null,
    user_id: (byUserId.user_id as string | null) ?? null,
    office_id: (byUserId.office_id as string | null) ?? null,
  };

  return reconcileDuplicateCounselorForLogin(admin, row, normalizedEmail);
}

async function counselorLoginInactiveMessage(
  admin: AdminClient,
  userId: string
): Promise<string | null> {
  const { data: profile } = await admin
    .from("profiles")
    .select("is_active")
    .eq("id", userId)
    .maybeSingle();
  if (profile?.is_active === false) {
    return "This counselor login is inactive. Ask your Employment Specialist or Joshua Tree administrator to reactivate your access.";
  }
  return null;
}

/**
 * Ensures the auth user for this email is linked on `counselors.user_id` with role `counselor`.
 * Fixes drift when login was enabled but the profile stayed `client`, or referral email moved.
 */
export async function syncCounselorPortalLoginForEmail(
  admin: AdminClient,
  email: string,
  options: { sendInvite: boolean } = { sendInvite: false }
): Promise<{ userId: string | null; notRegisteredMessage?: string }> {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes("@")) {
    return { userId: null };
  }

  let counselor;
  try {
    counselor = await findCounselorForLoginEmail(admin, normalized);
  } catch (err) {
    console.error("syncCounselorPortalLoginForEmail counselors lookup:", err);
    return { userId: null };
  }

  if (!counselor) {
    return { userId: null, notRegisteredMessage: counselorLoginNotRegisteredMessage() };
  }

  const referralEmail = (counselor.contact_email as string | null)?.trim().toLowerCase() ?? "";
  if (!referralEmail.includes("@")) {
    return { userId: null, notRegisteredMessage: COUNSELOR_NO_REFERRAL_EMAIL_MESSAGE };
  }

  const gate = await evaluateCounselorPortalLoginGate(admin, counselor.id as string);
  if (!gate.allowed) {
    return {
      userId: null,
      notRegisteredMessage: gate.message ?? counselorLoginNotRegisteredMessage(),
    };
  }

  let userId = await resolveAuthUserIdByEmail(admin, normalized);

  if (!userId) {
    const result = await activateCounselorLoginFromContactEmail(
      admin,
      {
        id: counselor.id as string,
        full_name: counselor.full_name as string,
        contact_email: counselor.contact_email as string | null,
        user_id: (counselor.user_id as string | null) ?? null,
      },
      { sendInvite: options.sendInvite }
    );

    if (result.outcome === "skipped") {
      return {
        userId: null,
        notRegisteredMessage: result.reason ?? counselorLoginNotRegisteredMessage(),
      };
    }

    userId = await resolveAuthUserIdByEmail(admin, normalized);
  } else {
    try {
      await linkCounselorLogin(
        admin,
        counselor.id as string,
        normalized,
        counselor.full_name as string,
        { sendInvite: options.sendInvite }
      );
    } catch (linkErr) {
      const message =
        linkErr instanceof Error ? linkErr.message : counselorLoginNotRegisteredMessage();
      return { userId: null, notRegisteredMessage: message };
    }
  }

  if (!userId) {
    return { userId: null, notRegisteredMessage: counselorLoginNotRegisteredMessage() };
  }

  const inactiveMessage = await counselorLoginInactiveMessage(admin, userId);
  if (inactiveMessage) {
    return { userId: null, notRegisteredMessage: inactiveMessage };
  }

  await ensureAuthUserConfirmedForLogin(admin, userId);

  return { userId };
}

/**
 * When a counselor is on file with this referral email but login was never enabled,
 * create the auth user silently so magic-link OTP can be sent.
 */
export async function provisionCounselorLoginForMagicLink(
  admin: AdminClient,
  email: string
): Promise<{ userId: string | null; notRegisteredMessage?: string }> {
  return syncCounselorPortalLoginForEmail(admin, email, { sendInvite: false });
}

/** Silent auth + profile link after referral intake (no invite email). */
export async function provisionCounselorLoginAfterReferral(
  admin: AdminClient,
  email: string
): Promise<void> {
  try {
    await provisionCounselorLoginForMagicLink(admin, email);
  } catch (err) {
    console.error("provisionCounselorLoginAfterReferral:", err);
  }
}

export async function linkCounselorLogin(
  admin: AdminClient,
  counselorId: string,
  email: string,
  fullName: string,
  options: { sendInvite: boolean }
): Promise<string> {
  const normalizedEmail = email.trim().toLowerCase();
  let userId = await findAuthUserIdByEmail(admin, normalizedEmail);

  if (!userId) {
    userId = await provisionStaffAuthUser(
      admin,
      normalizedEmail,
      { full_name: fullName },
      { sendInvite: options.sendInvite }
    );
  } else {
    const blocked = await assertStaffUserEditable(admin, userId);
    if (blocked) {
      throw new Error(blocked.error);
    }

    const { data: existing } = await admin
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle();

    const role = existing?.role as string | undefined;
    if (role && !["counselor", "client"].includes(role)) {
      throw new Error(
        `This account already has the “${role}” role and cannot be converted to counselor.`
      );
    }
  }

  await upsertStaffProfile(admin, userId, {
    role: "counselor",
    full_name: fullName,
    is_active: true,
  });

  const { error: linkErr } = await admin
    .from("counselors")
    .update({ user_id: userId })
    .eq("id", counselorId);
  if (linkErr && !linkErr.message.includes("Could not find the 'user_id'")) {
    throw new Error(linkErr.message);
  }

  return userId;
}

export type CounselorLoginActivationResult = {
  counselorId: string;
  fullName: string;
  email: string | null;
  outcome: "activated" | "reactivated" | "skipped";
  reason?: string;
};

export async function activateCounselorLoginFromContactEmail(
  admin: AdminClient,
  counselor: {
    id: string;
    full_name: string;
    contact_email: string | null;
    user_id: string | null;
  },
  options: { sendInvite: boolean }
): Promise<CounselorLoginActivationResult> {
  const base = {
    counselorId: counselor.id,
    fullName: counselor.full_name,
    email: counselor.contact_email?.trim().toLowerCase() ?? null,
  };

  const email = counselor.contact_email?.trim().toLowerCase() ?? "";

  if (counselor.user_id && email.includes("@")) {
    try {
      await linkCounselorLogin(admin, counselor.id, email, counselor.full_name, options);
      return { ...base, email, outcome: "reactivated" };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not link counselor login";
      return { ...base, outcome: "skipped", reason: message };
    }
  }

  if (counselor.user_id) {
    const blocked = await assertStaffUserEditable(admin, counselor.user_id);
    if (blocked) {
      return { ...base, outcome: "skipped", reason: blocked.error };
    }
    await upsertStaffProfile(admin, counselor.user_id, {
      role: "counselor",
      full_name: counselor.full_name,
      is_active: true,
    });
    return { ...base, outcome: "reactivated" };
  }

  if (!email.includes("@")) {
    return { ...base, outcome: "skipped", reason: "No referral email on file" };
  }

  await linkCounselorLogin(admin, counselor.id, email, counselor.full_name, options);
  return { ...base, email, outcome: "activated" };
}

export async function listCounselorIdsForOffice(
  admin: AdminClient,
  officeId: string
): Promise<string[]> {
  const ids = new Set<string>();

  const { data: assignments } = await admin
    .from("counselor_office_assignments")
    .select("counselor_id")
    .eq("office_id", officeId);
  for (const row of assignments ?? []) {
    if (row.counselor_id) ids.add(row.counselor_id as string);
  }

  const { data: legacy } = await admin.from("counselors").select("id").eq("office_id", officeId);
  for (const row of legacy ?? []) {
    if (row.id) ids.add(row.id as string);
  }

  return [...ids];
}

export async function bulkActivateCounselorLoginsForOffice(
  admin: AdminClient,
  officeId: string,
  options: { sendInvite: boolean }
): Promise<{
  results: CounselorLoginActivationResult[];
  activated: number;
  reactivated: number;
  skipped: number;
}> {
  const counselorIds = await listCounselorIdsForOffice(admin, officeId);
  if (counselorIds.length === 0) {
    return { results: [], activated: 0, reactivated: 0, skipped: 0 };
  }

  const { data: counselors, error } = await admin
    .from("counselors")
    .select("id, full_name, contact_email, user_id")
    .in("id", counselorIds);

  if (error) {
    throw new Error(error.message);
  }

  const results: CounselorLoginActivationResult[] = [];
  let activated = 0;
  let reactivated = 0;
  let skipped = 0;

  for (const row of counselors ?? []) {
    const result = await activateCounselorLoginFromContactEmail(
      admin,
      {
        id: row.id as string,
        full_name: row.full_name as string,
        contact_email: (row.contact_email as string | null) ?? null,
        user_id: (row.user_id as string | null) ?? null,
      },
      options
    );
    results.push(result);
    if (result.outcome === "activated") activated++;
    else if (result.outcome === "reactivated") reactivated++;
    else skipped++;
  }

  return { results, activated, reactivated, skipped };
}

/** Silent login provisioning for every counselor with a referral email (all offices). */
export async function backfillAllEligibleCounselorLogins(
  admin: AdminClient,
  options: { sendInvite: boolean } = { sendInvite: false }
): Promise<{
  results: CounselorLoginActivationResult[];
  activated: number;
  reactivated: number;
  skipped: number;
}> {
  const { data: counselors, error } = await admin
    .from("counselors")
    .select("id, full_name, contact_email, user_id");

  if (error) {
    throw new Error(error.message);
  }

  const results: CounselorLoginActivationResult[] = [];
  let activated = 0;
  let reactivated = 0;
  let skipped = 0;

  for (const row of counselors ?? []) {
    const email = (row.contact_email as string | null)?.trim().toLowerCase() ?? "";
    if (!email.includes("@")) {
      skipped++;
      continue;
    }
    const gate = await evaluateCounselorPortalLoginGate(admin, row.id as string);
    if (!gate.allowed) {
      results.push({
        counselorId: row.id as string,
        fullName: row.full_name as string,
        email,
        outcome: "skipped",
        reason: gate.message ?? "Office not active",
      });
      skipped++;
      continue;
    }
    const result = await activateCounselorLoginFromContactEmail(
      admin,
      {
        id: row.id as string,
        full_name: row.full_name as string,
        contact_email: (row.contact_email as string | null) ?? null,
        user_id: (row.user_id as string | null) ?? null,
      },
      options
    );
    results.push(result);
    if (result.outcome === "activated") activated++;
    else if (result.outcome === "reactivated") reactivated++;
    else skipped++;
  }

  return { results, activated, reactivated, skipped };
}

export async function replaceCounselorOfficeAssignments(
  admin: AdminClient,
  counselorId: string,
  officeIds: string[],
  primaryOfficeId?: string
): Promise<void> {
  const unique = [...new Set(officeIds.filter(Boolean))];
  const primary = primaryOfficeId ?? unique[0];

  if (primary) {
    const { error: officeErr } = await admin
      .from("counselors")
      .update({ office_id: primary })
      .eq("id", counselorId);
    if (officeErr && !officeErr.message.includes("Could not find")) {
      throw new Error(officeErr.message);
    }
  }

  const { error: clearErr } = await admin
    .from("counselor_office_assignments")
    .delete()
    .eq("counselor_id", counselorId);
  if (clearErr) throw new Error(clearErr.message);

  if (unique.length === 0) return;

  const { error: insertErr } = await admin.from("counselor_office_assignments").insert(
    unique.map((office_id) => ({
      counselor_id: counselorId,
      office_id,
    }))
  );
  if (insertErr) throw new Error(insertErr.message);
}

export type CaseloadReleaseResult = {
  totalClients: number;
  reassignedToSupervisor: number;
  leftUnassigned: number;
  alreadyReassigned: number;
};

async function isActiveSupervisor(admin: AdminClient, userId: string): Promise<boolean> {
  const { data } = await admin
    .from("profiles")
    .select("role, is_active")
    .eq("id", userId)
    .maybeSingle();
  if (!data || data.is_active === false) return false;
  return canAssignAsClientSupervisor(data.role as string | null);
}

/** Assign (or reassign) a client caseload row and message routing to one staff user. */
export async function assignClientCaseload(
  admin: AdminClient,
  clientId: string,
  esUserId: string,
  options: { actorUserId?: string | null; source?: string } = {}
): Promise<void> {
  const { data: beforeRow } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", clientId)
    .limit(1)
    .maybeSingle();
  const beforeEsId = (beforeRow?.es_user_id as string | undefined) ?? null;

  const { error: clearErr } = await admin
    .from("es_client_assignments")
    .delete()
    .eq("client_id", clientId);
  if (clearErr) throw new Error(clearErr.message);

  const { error: assignErr } = await admin.from("es_client_assignments").insert({
    es_user_id: esUserId,
    client_id: clientId,
  });
  if (assignErr) throw new Error(assignErr.message);

  await recordEsClientAssignmentEvent(admin, {
    clientId,
    esUserId,
    actorUserId: options.actorUserId,
    source: options.source ?? "assignClientCaseload",
  });
  await recordEsAssignmentChangedEvent(admin, {
    clientId,
    beforeEsUserId: beforeEsId,
    afterEsUserId: esUserId,
    actorUserId: options.actorUserId,
    source: options.source ?? "assignClientCaseload",
  });

  const { error: threadErr } = await admin
    .from("client_message_threads")
    .update({ current_es_user_id: esUserId })
    .eq("client_id", clientId);
  if (threadErr) throw new Error(threadErr.message);

  await ensureClientDefaultSupervisor(admin, clientId);
}

async function resolveSupervisorForClient(
  admin: AdminClient,
  opts: {
    departingEsUserId: string;
    clientId: string;
    linkedSupervisorIds: string[];
    clientSupervisorUserId?: string | null;
  }
): Promise<string | null> {
  const clientSupervisor = (opts.clientSupervisorUserId ?? "").trim();
  if (clientSupervisor && (await isActiveSupervisor(admin, clientSupervisor))) {
    return clientSupervisor;
  }

  for (const supervisorId of opts.linkedSupervisorIds) {
    if (await isActiveSupervisor(admin, supervisorId)) {
      return supervisorId;
    }
  }

  return null;
}

/**
 * Release an ES/supervisor caseload. When reassignToSupervisor is true (default),
 * each client moves to their supervisor unless they already have another assignee.
 */
export async function releaseStaffCaseloadAssignments(
  admin: AdminClient,
  userId: string,
  options: { reassignToSupervisor?: boolean } = {}
): Promise<CaseloadReleaseResult> {
  const reassignToSupervisor = options.reassignToSupervisor !== false;

  const { data: links, error: listErr } = await admin
    .from("es_client_assignments")
    .select("client_id")
    .eq("es_user_id", userId);
  if (listErr) throw new Error(listErr.message);

  const clientIds = [...new Set((links ?? []).map((row) => row.client_id as string).filter(Boolean))];

  const { data: supervisorLinks } = await admin
    .from("supervisor_es_assignments")
    .select("supervisor_user_id")
    .eq("es_user_id", userId);
  const linkedSupervisorIds = [
    ...new Set((supervisorLinks ?? []).map((row) => row.supervisor_user_id as string).filter(Boolean)),
  ];

  const result: CaseloadReleaseResult = {
    totalClients: clientIds.length,
    reassignedToSupervisor: 0,
    leftUnassigned: 0,
    alreadyReassigned: 0,
  };

  if (clientIds.length === 0) {
    return result;
  }

  const { data: clientRows } = await admin
    .from("clients")
    .select("id, supervisor_user_id")
    .in("id", clientIds);

  const supervisorByClient = new Map(
    (clientRows ?? []).map((row) => [row.id as string, (row.supervisor_user_id as string | null) ?? null])
  );

  for (const clientId of clientIds) {
    const { data: currentAssignment } = await admin
      .from("es_client_assignments")
      .select("es_user_id")
      .eq("client_id", clientId)
      .maybeSingle();

    const currentAssignee = (currentAssignment?.es_user_id as string | undefined) ?? null;
    if (currentAssignee && currentAssignee !== userId) {
      result.alreadyReassigned += 1;
      continue;
    }

    if (reassignToSupervisor) {
      const supervisorId = await resolveSupervisorForClient(admin, {
        departingEsUserId: userId,
        clientId,
        linkedSupervisorIds,
        clientSupervisorUserId: supervisorByClient.get(clientId),
      });

      if (supervisorId) {
        await assignClientCaseload(admin, clientId, supervisorId);
        result.reassignedToSupervisor += 1;
        continue;
      }
    }

    const { error: clearErr } = await admin
      .from("es_client_assignments")
      .delete()
      .eq("client_id", clientId)
      .eq("es_user_id", userId);
    if (clearErr) throw new Error(clearErr.message);

    const { error: threadErr } = await admin
      .from("client_message_threads")
      .update({ current_es_user_id: null })
      .eq("client_id", clientId)
      .eq("current_es_user_id", userId);
    if (threadErr) throw new Error(threadErr.message);

    await recordEsAssignmentChangedEvent(admin, {
      clientId,
      beforeEsUserId: currentAssignee ?? userId,
      afterEsUserId: null,
      source: "releaseStaffCaseload",
    });

    result.leftUnassigned += 1;
  }

  return result;
}

/** @deprecated Use releaseStaffCaseloadAssignments. */
export async function clearStaffCaseloadAssignments(
  admin: AdminClient,
  userId: string
): Promise<number> {
  const result = await releaseStaffCaseloadAssignments(admin, userId, {
    reassignToSupervisor: false,
  });
  return result.totalClients;
}

/**
 * Reassign unassigned active clients to their supervisor (repair after ES removal).
 * Skips clients that already have a caseload assignee.
 */
export async function repairOrphanedClientsToSupervisors(
  admin: AdminClient,
  options: { esUserId?: string | null } = {}
): Promise<CaseloadReleaseResult> {
  const esUserId = (options.esUserId ?? "").trim() || null;

  const { data: assignedRows, error: assignedErr } = await admin
    .from("es_client_assignments")
    .select("client_id");
  if (assignedErr) throw new Error(assignedErr.message);

  const assignedClientIds = new Set(
    (assignedRows ?? []).map((row) => row.client_id as string).filter(Boolean)
  );

  let candidateClientIds: string[] = [];

  if (esUserId) {
    const { data: timeRows, error: timeErr } = await admin
      .from("es_time_entries")
      .select("client_id")
      .eq("es_user_id", esUserId)
      .not("client_id", "is", null);
    if (timeErr) throw new Error(timeErr.message);

    candidateClientIds = [
      ...new Set((timeRows ?? []).map((row) => row.client_id as string).filter(Boolean)),
    ].filter((id) => !assignedClientIds.has(id));
  } else {
    let clientQuery = admin
      .from("clients")
      .select("id, supervisor_user_id")
      .eq("intake_status", "active")
      .not("supervisor_user_id", "is", null);

    const { data: clientRows, error: clientErr } = await clientQuery;
    if (clientErr?.message?.includes("supervisor_user_id")) {
      return {
        totalClients: 0,
        reassignedToSupervisor: 0,
        leftUnassigned: 0,
        alreadyReassigned: 0,
      };
    }
    if (clientErr) throw new Error(clientErr.message);

    candidateClientIds = (clientRows ?? [])
      .map((row) => row.id as string)
      .filter((id) => !assignedClientIds.has(id));
  }

  const result: CaseloadReleaseResult = {
    totalClients: candidateClientIds.length,
    reassignedToSupervisor: 0,
    leftUnassigned: 0,
    alreadyReassigned: 0,
  };

  if (candidateClientIds.length === 0) {
    return result;
  }

  const { data: clients } = await admin
    .from("clients")
    .select("id, supervisor_user_id")
    .in("id", candidateClientIds);

  for (const client of clients ?? []) {
    const clientId = client.id as string;

    if (assignedClientIds.has(clientId)) {
      result.alreadyReassigned += 1;
      continue;
    }

    const supervisorId = (client.supervisor_user_id as string | null) ?? null;
    if (!supervisorId || !(await isActiveSupervisor(admin, supervisorId))) {
      result.leftUnassigned += 1;
      continue;
    }

    await assignClientCaseload(admin, clientId, supervisorId);
    assignedClientIds.add(clientId);
    result.reassignedToSupervisor += 1;
  }

  return result;
}

/** Soft-remove a field specialist from day-to-day use (login kept, inactive). */
export async function softRemoveEmploymentSpecialist(
  admin: AdminClient,
  userId: string
): Promise<CaseloadReleaseResult> {
  const release = await releaseStaffCaseloadAssignments(admin, userId, {
    reassignToSupervisor: true,
  });
  await admin.from("supervisor_es_assignments").delete().eq("es_user_id", userId);
  await replaceStaffOfficeAssignments(admin, userId, []);

  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();
  const role =
    profile?.role === "transition_specialist" ? "transition_specialist" : "es";

  await upsertStaffProfile(admin, userId, {
    role,
    is_active: false,
    staff_removed_at: new Date().toISOString(),
  });
  return release;
}

/** Permanently remove Auth user + profile (cascades assignment FKs). */
export async function hardDeleteStaffAuthUser(admin: AdminClient, userId: string): Promise<void> {
  await releaseStaffCaseloadAssignments(admin, userId, { reassignToSupervisor: true });
  await admin.from("supervisor_es_assignments").delete().eq("es_user_id", userId);
  await admin.from("supervisor_es_assignments").delete().eq("supervisor_user_id", userId);
  await replaceStaffOfficeAssignments(admin, userId, []);

  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) throw new Error(error.message);
}

export async function countClientsForCounselor(
  admin: AdminClient,
  counselorId: string,
  loginUserId?: string | null
): Promise<number> {
  if (loginUserId && loginUserId !== counselorId) {
    const { count, error } = await admin
      .from("clients")
      .select("id", { count: "exact", head: true })
      .or(`counselor_id.eq.${counselorId},counselor_id.eq.${loginUserId}`);
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  const { count, error } = await admin
    .from("clients")
    .select("id", { count: "exact", head: true })
    .eq("counselor_id", counselorId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}
