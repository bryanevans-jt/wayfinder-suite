/**
 * Traditional SE (GVRA 2027+) monthly timesheet signatures and email-signing allowances.
 * Modelled on IJP attestation: one signature set per client/service month; new month ⇒ new signatures.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isTraditionalSupportedEmploymentService } from "@wayfinder/branding";
import { isGvraSeFormsEffective } from "./gvra-se-activity";
import { isSuperAdminRole } from "./roles";

export type SeTimesheetSignatureRow = {
  id: string;
  client_id: string;
  service_month: string;
  participant_signature_data_url: string | null;
  participant_signed_at: string | null;
  participant_signed_by: string | null;
  guardian_signature_data_url: string | null;
  guardian_signed_at: string | null;
  guardian_signed_by: string | null;
  timesheet_drive_file_id: string | null;
  timesheet_drive_file_name: string | null;
  created_at: string;
  updated_at: string;
};

export type SeTimesheetEmailSigningAllowanceRow = {
  id: string;
  client_id: string;
  service_month: string;
  allowed_by: string;
  allowed_at: string;
};

const SERVICE_MONTH_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;

/** Normalize YYYY-MM or YYYY-MM-DD to first-of-month YYYY-MM-01. */
export function normalizeSeTimesheetServiceMonth(
  value: string | null | undefined
): string | null {
  const raw = (value ?? "").trim();
  const match = SERVICE_MONTH_RE.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
}

/** Date-only label for printing beside a signature (never stamp time onto the image). */
export function formatSeTimesheetSignatureDate(
  signedAtIso: string | null | undefined
): string {
  if (!signedAtIso) return "";
  const day = signedAtIso.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(`${day}T12:00:00`));
  } catch {
    return day;
  }
}

/** Only super_admin may allow emailed SE timesheet signing for a client/month. */
export function canAllowSeTimesheetEmailSigning(
  role: string | null | undefined
): boolean {
  return isSuperAdminRole(role);
}

/**
 * When a signature arrives after a timesheet was already submitted to Drive,
 * the Drive file should be rebuilt so the PDF includes the new signature.
 */
export function seTimesheetNeedsDriveRegenerate(row: {
  timesheet_drive_file_id?: string | null;
} | null | undefined): boolean {
  return Boolean(row?.timesheet_drive_file_id?.trim());
}

/**
 * Billable Hours / SE Time Sheet PDF: use official GVRA SE timesheet fill path
 * for Traditional Supported Employment when the service month is 2027-01+.
 */
export function shouldUseGvraSeTimesheetPdfLayout(opts: {
  serviceName: string | null | undefined;
  /** YYYY-MM or YYYY-MM-DD service month */
  monthKey: string | null | undefined;
}): boolean {
  const name = (opts.serviceName ?? "").trim();
  if (!name) return false;
  if (
    !isTraditionalSupportedEmploymentService({
      id: "layout-check",
      name,
    })
  ) {
    return false;
  }
  return isGvraSeFormsEffective(opts.monthKey);
}

export async function loadSeTimesheetSignature(
  admin: SupabaseClient,
  clientId: string,
  serviceMonth: string
): Promise<SeTimesheetSignatureRow | null> {
  const month = normalizeSeTimesheetServiceMonth(serviceMonth);
  if (!month) return null;

  const { data, error } = await admin
    .from("se_timesheet_signatures")
    .select(
      "id, client_id, service_month, participant_signature_data_url, participant_signed_at, participant_signed_by, guardian_signature_data_url, guardian_signed_at, guardian_signed_by, timesheet_drive_file_id, timesheet_drive_file_name, created_at, updated_at"
    )
    .eq("client_id", clientId)
    .eq("service_month", month)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as SeTimesheetSignatureRow | null) ?? null;
}

export type UpsertSeTimesheetSignatureInput = {
  clientId: string;
  serviceMonth: string;
  signedBy: string;
  /** Required — participant signature is always collected. */
  participantSignatureDataUrl: string;
  /** Optional guardian signature. */
  guardianSignatureDataUrl?: string | null;
  /** When true, clear any existing guardian signature. */
  clearGuardian?: boolean;
};

export async function upsertSeTimesheetSignature(
  admin: SupabaseClient,
  input: UpsertSeTimesheetSignatureInput
): Promise<{
  row: SeTimesheetSignatureRow;
  needsDriveRegenerate: boolean;
}> {
  const month = normalizeSeTimesheetServiceMonth(input.serviceMonth);
  if (!month) {
    throw new Error("Invalid service month.");
  }
  if (!isGvraSeFormsEffective(month)) {
    throw new Error("SE timesheet signatures apply to January 2027 and later.");
  }

  const participantUrl = input.participantSignatureDataUrl.trim();
  if (!participantUrl.startsWith("data:image/")) {
    throw new Error("Participant signature is required.");
  }

  const prior = await loadSeTimesheetSignature(admin, input.clientId, month);
  const nowIso = new Date().toISOString();

  const guardianUrl =
    input.clearGuardian === true
      ? null
      : input.guardianSignatureDataUrl === undefined
        ? (prior?.guardian_signature_data_url ?? null)
        : input.guardianSignatureDataUrl?.trim() || null;

  if (guardianUrl && !guardianUrl.startsWith("data:image/")) {
    throw new Error("Guardian signature must be an image data URL.");
  }

  const guardianChanged =
    input.clearGuardian === true ||
    (input.guardianSignatureDataUrl !== undefined &&
      guardianUrl !== (prior?.guardian_signature_data_url ?? null));

  const payload = {
    client_id: input.clientId,
    service_month: month,
    participant_signature_data_url: participantUrl,
    participant_signed_at: nowIso,
    participant_signed_by: input.signedBy,
    guardian_signature_data_url: guardianUrl,
    guardian_signed_at: guardianUrl
      ? guardianChanged || !prior?.guardian_signed_at
        ? nowIso
        : prior.guardian_signed_at
      : null,
    guardian_signed_by: guardianUrl
      ? guardianChanged || !prior?.guardian_signed_by
        ? input.signedBy
        : prior.guardian_signed_by
      : null,
    updated_at: nowIso,
  };

  const { data, error } = await admin
    .from("se_timesheet_signatures")
    .upsert(payload, { onConflict: "client_id,service_month" })
    .select(
      "id, client_id, service_month, participant_signature_data_url, participant_signed_at, participant_signed_by, guardian_signature_data_url, guardian_signed_at, guardian_signed_by, timesheet_drive_file_id, timesheet_drive_file_name, created_at, updated_at"
    )
    .single();

  if (error) throw new Error(error.message);

  const row = data as SeTimesheetSignatureRow;
  return {
    row: {
      ...row,
      // Preserve prior Drive ids until regenerate updates them.
      timesheet_drive_file_id:
        row.timesheet_drive_file_id ?? prior?.timesheet_drive_file_id ?? null,
      timesheet_drive_file_name:
        row.timesheet_drive_file_name ?? prior?.timesheet_drive_file_name ?? null,
    },
    needsDriveRegenerate: seTimesheetNeedsDriveRegenerate(prior ?? row),
  };
}

export async function updateSeTimesheetDriveFile(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    driveFileId: string | null;
    driveFileName: string | null;
  }
): Promise<void> {
  const month = normalizeSeTimesheetServiceMonth(opts.serviceMonth);
  if (!month) throw new Error("Invalid service month.");

  const { error } = await admin
    .from("se_timesheet_signatures")
    .update({
      timesheet_drive_file_id: opts.driveFileId,
      timesheet_drive_file_name: opts.driveFileName,
      updated_at: new Date().toISOString(),
    })
    .eq("client_id", opts.clientId)
    .eq("service_month", month);

  if (error) throw new Error(error.message);
}

export async function loadSeTimesheetEmailSigningAllowed(
  admin: SupabaseClient,
  clientId: string,
  serviceMonth: string
): Promise<boolean> {
  const month = normalizeSeTimesheetServiceMonth(serviceMonth);
  if (!month) return false;

  const { data, error } = await admin
    .from("se_timesheet_email_signing_allowances")
    .select("id")
    .eq("client_id", clientId)
    .eq("service_month", month)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return Boolean(data?.id);
}

/**
 * Allow or revoke emailed SE timesheet signing for a client/month.
 * Does not send any email — allowance only.
 */
export async function setSeTimesheetEmailSigningAllowance(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    allowed: boolean;
    allowedBy: string;
  }
): Promise<{ allowed: boolean }> {
  const month = normalizeSeTimesheetServiceMonth(opts.serviceMonth);
  if (!month) throw new Error("Invalid service month.");
  if (!isGvraSeFormsEffective(month)) {
    throw new Error("SE timesheet email signing applies to January 2027 and later.");
  }

  if (!opts.allowed) {
    const { error } = await admin
      .from("se_timesheet_email_signing_allowances")
      .delete()
      .eq("client_id", opts.clientId)
      .eq("service_month", month);
    if (error) throw new Error(error.message);
    return { allowed: false };
  }

  const { error } = await admin.from("se_timesheet_email_signing_allowances").upsert(
    {
      client_id: opts.clientId,
      service_month: month,
      allowed_by: opts.allowedBy,
      allowed_at: new Date().toISOString(),
    },
    { onConflict: "client_id,service_month" }
  );
  if (error) throw new Error(error.message);
  return { allowed: true };
}
