import type { SupabaseClient } from "@supabase/supabase-js";

/** Loose but practical single-address check for referral notify inboxes. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Parse comma-separated referral notify addresses: trim, dedupe (case-insensitive), validate shape.
 */
export function parseReferralNotifyEmails(raw: string | null | undefined): string[] {
  const parts = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    if (!EMAIL_SHAPE.test(part)) continue;
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out;
}

const ADMIN_TIER_NOTIFY_ROLES = ["super_admin", "admin", "operations_specialist"] as const;

/** Active admin-tier staff auth emails (fallback when referral notify inbox is unset). */
export async function loadActiveAdminTierUserEmails(admin: SupabaseClient): Promise<string[]> {
  const { data: profiles } = await admin
    .from("profiles")
    .select("id")
    .in("role", [...ADMIN_TIER_NOTIFY_ROLES])
    .eq("is_active", true);

  const ids = new Set((profiles ?? []).map((p) => p.id as string));
  if (ids.size === 0) return [];

  const seen = new Set<string>();
  const emails: string[] = [];
  let page = 1;
  for (;;) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    const users = data?.users ?? [];
    for (const user of users) {
      if (!ids.has(user.id)) continue;
      const email = (user.email ?? "").trim();
      if (!email || !EMAIL_SHAPE.test(email)) continue;
      const key = email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      emails.push(email);
    }
    if (users.length < 1000) break;
    page += 1;
  }
  return emails;
}