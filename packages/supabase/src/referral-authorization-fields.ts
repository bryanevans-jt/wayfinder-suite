/**
 * Authorization hours + end date fields.
 *
 * - All vocational services may collect these as OPTIONAL fields
 *   (`serviceAllowsAuthorizationHoursAndEndDateFields`).
 * - WRT / IJP / Job Coaching keep the historical “supported” affinity used for
 *   monthly-report soft-visibility (`serviceSupportsAuthorizedHoursFields`).
 * - Warnings/locks are data-driven: blank hours/end never trigger; values that
 *   are set are evaluated for any service.
 *
 * One client row = one current service enrollment; Begin New Service creates a new row.
 */

import { isIndividualJobPlacementServiceName } from "@wayfinder/branding";
import {
  canViewClientProfiles,
  isAccountantRole,
  isAdminTierRole,
  isFieldSpecialistRole,
  isSupervisorRole,
  isSupervisorTierRole,
} from "./roles";

/** Same set as canManageReferrals — kept local to avoid a circular import. */
function isReferralManagerRole(role: string | null | undefined): boolean {
  return isAdminTierRole(role);
}

/**
 * Production catalog / form labels for services that use authorized hours fields.
 * Includes legacy "(GA)" catalog names so checks keep working before/after rename.
 */
export const AUTHORIZED_HOURS_SERVICE_NAMES = [
  "Workplace Readiness Training",
  "Workplace Readiness Training (GA)",
  "Individual Job Placement",
  "Individual Job Placement (GA)",
  "Job Coaching",
  "Job Coaching (GA)",
] as const;

/**
 * Historical WRT / IJP / Job Coaching affinity (monthly-report soft-visibility).
 * Prefer `serviceAllowsAuthorizationHoursAndEndDateFields` for entry/display gates.
 */
export function serviceSupportsAuthorizedHoursFields(
  serviceNameOrLabel: string | null | undefined
): boolean {
  const n = (serviceNameOrLabel ?? "").trim().toLowerCase();
  if (!n) return false;

  // Exact / known catalog + form labels (covers bare and "(GA)" variants).
  for (const known of AUTHORIZED_HOURS_SERVICE_NAMES) {
    if (n === known.toLowerCase()) return true;
  }

  // IJP is one service: "IJP", "Individual Job Placement", "Individual Job Placement (GA)".
  if (isIndividualJobPlacementServiceName(serviceNameOrLabel)) return true;

  // Substring / abbreviation fallbacks for historical or display variants.
  if (n.includes("workplace readiness") || n.includes("job readiness")) return true;
  if (n === "wrt" || n.startsWith("wrt ") || n.includes("(wrt)")) return true;
  // Job Coaching — avoid matching unrelated "coach" strings by requiring the phrase.
  if (n.includes("job coaching")) return true;

  return false;
}

/**
 * Any named service may collect optional authorization hours and end date.
 * Empty / unknown service names stay gated off (no blank service enrollment).
 */
export function serviceAllowsAuthorizationHoursAndEndDateFields(
  serviceNameOrLabel: string | null | undefined
): boolean {
  return (serviceNameOrLabel ?? "").trim().length > 0;
}

export type ParseAuthorizedHoursResult =
  | { ok: true; value: number | null }
  | { ok: false; error: string };

/** Empty / null → null (optional). Rejects negatives and non-numeric input. */
export function parseAuthorizedHours(raw: unknown): ParseAuthorizedHoursResult {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { ok: false, error: "Authorized hours must be a valid number." };
    }
    if (raw < 0) {
      return { ok: false, error: "Authorized hours cannot be negative." };
    }
    return { ok: true, value: raw };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: null };
    const n = Number(trimmed);
    if (!Number.isFinite(n)) {
      return { ok: false, error: "Authorized hours must be a valid number." };
    }
    if (n < 0) {
      return { ok: false, error: "Authorized hours cannot be negative." };
    }
    return { ok: true, value: n };
  }
  return { ok: false, error: "Authorized hours must be a valid number." };
}

export type ParseAuthorizationEndDateResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

export type ParseAuthorizationStartDateResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Empty / null → null (optional). Requires a real calendar YYYY-MM-DD date. */
export function parseAuthorizationEndDate(raw: unknown): ParseAuthorizationEndDateResult {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: "Authorization end date must be a valid date." };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!ISO_DATE.test(trimmed)) {
    return { ok: false, error: "Authorization end date must be a valid date (YYYY-MM-DD)." };
  }
  const [y, m, d] = trimmed.split("-").map((p) => Number(p));
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m! - 1 ||
    dt.getUTCDate() !== d
  ) {
    return { ok: false, error: "Authorization end date must be a valid date." };
  }
  return { ok: true, value: trimmed };
}

/**
 * Optional Authorization Start Date for create/edit forms across all services.
 * Empty / null → null (caller may default to today when inserting a row).
 */
export function parseOptionalAuthorizationStartDate(
  raw: unknown
): ParseAuthorizationEndDateResult {
  return parseAuthorizationEndDate(raw);
}

/** Required when a start date must be present (e.g. after applying a today default). */
export function parseAuthorizationStartDate(raw: unknown): ParseAuthorizationStartDateResult {
  const parsed = parseOptionalAuthorizationStartDate(raw);
  if (!parsed.ok) {
    return parsed;
  }
  if (!parsed.value) {
    return { ok: false, error: "Authorization start date is required." };
  }
  return { ok: true, value: parsed.value };
}

/**
 * When both start and end are present, end must be on/after start (DB check).
 * Blank end or missing start is allowed (optional end / unclear → do not block).
 */
export function validateOptionalAuthorizationEndAgainstStart(opts: {
  startDate: string | null | undefined;
  endDate: string | null | undefined;
}): { ok: true } | { ok: false; error: string } {
  const start = (opts.startDate ?? "").trim().slice(0, 10);
  const end = (opts.endDate ?? "").trim().slice(0, 10);
  if (!end || !start) return { ok: true };
  if (!ISO_DATE.test(start) || !ISO_DATE.test(end)) return { ok: true };
  if (end < start) {
    return { ok: false, error: "End date must be on or after the start date." };
  }
  return { ok: true };
}

/**
 * Who may see these fields on a client profile (when the service supports them).
 * Assigned ES/TS and supervisors still need caseload / visibility checks at the API.
 */
export function canViewClientAuthorizedHoursFields(role: string | null | undefined): boolean {
  return (
    isFieldSpecialistRole(role) ||
    isSupervisorRole(role) ||
    isSupervisorTierRole(role) ||
    canViewClientProfiles(role) ||
    isReferralManagerRole(role)
  );
}

/**
 * Who may add a new authorization row on the client profile (not referral intake).
 */
export function canAddClientAuthorization(role: string | null | undefined): boolean {
  return isAdminTierRole(role) || isAccountantRole(role);
}

/**
 * Who may edit authorization number, hours, or end date (referral queue / profile).
 * Field specialists and supervisors are view-only; ops/admin tier and accounts specialist may write.
 */
export function canEditClientAuthorizedHoursFields(role: string | null | undefined): boolean {
  return isReferralManagerRole(role) || isAdminTierRole(role) || isAccountantRole(role);
}

/** Referral / intake forms — same write rule as profile authorization fields. */
export function canEditReferralAuthorizationFields(role: string | null | undefined): boolean {
  return canEditClientAuthorizedHoursFields(role);
}
