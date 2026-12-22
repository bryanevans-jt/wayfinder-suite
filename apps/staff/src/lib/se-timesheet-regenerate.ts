import type { SupabaseClient } from "@supabase/supabase-js";
import {
  loadSeTimesheetSignature,
  normalizeSeTimesheetServiceMonth,
  seTimesheetNeedsDriveRegenerate,
  updateSeTimesheetDriveFile,
  type SeTimesheetSignatureRow,
} from "@wayfinder/supabase/gvra-se-timesheet-signatures";
import { fillGvraSeTimesheetPdfBytes } from "@/lib/gvra-se-timesheet-pdf";

export type SeTimesheetRegenerateResult = {
  attempted: boolean;
  rebuilt: boolean;
  /** True when official template / fill is not available yet; signature row still saved. */
  templateMissing: boolean;
  error?: string;
};

/**
 * When a participant/guardian signature is saved and a Drive timesheet already exists,
 * rebuild the Drive file. If the official PDF template is missing, skip upload but leave
 * the signature row intact (caller already upserted signatures).
 */
export async function regenerateSeTimesheetDriveIfNeeded(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    /** Prior row (before or after upsert) used to detect existing Drive file. */
    signatureRow?: SeTimesheetSignatureRow | null;
    reportData?: Record<string, unknown>;
    /**
     * Optional Drive uploader. When omitted (or when fill throws template-missing),
     * regenerate is skipped without failing the signature save.
     */
    uploadToDrive?: (pdf: Uint8Array) => Promise<{ fileId: string; fileName: string }>;
  }
): Promise<SeTimesheetRegenerateResult> {
  const month = normalizeSeTimesheetServiceMonth(opts.serviceMonth);
  if (!month) {
    return { attempted: false, rebuilt: false, templateMissing: false, error: "Invalid service month." };
  }

  const row =
    opts.signatureRow ?? (await loadSeTimesheetSignature(admin, opts.clientId, month));
  if (!seTimesheetNeedsDriveRegenerate(row)) {
    return { attempted: false, rebuilt: false, templateMissing: false };
  }

  try {
    const pdf = await fillGvraSeTimesheetPdfBytes({
      ...(opts.reportData ?? {}),
      clientId: opts.clientId,
      serviceMonth: month,
      month: month.slice(0, 7),
      signatures: {
        participantDataUrl: row?.participant_signature_data_url ?? null,
        participantSignedAt: row?.participant_signed_at ?? null,
        guardianDataUrl: row?.guardian_signature_data_url ?? null,
        guardianSignedAt: row?.guardian_signed_at ?? null,
      },
    });

    if (!opts.uploadToDrive) {
      // Fill succeeded but no uploader wired yet — treat as stubbed rebuild.
      return { attempted: true, rebuilt: false, templateMissing: false };
    }

    const uploaded = await opts.uploadToDrive(pdf);
    await updateSeTimesheetDriveFile(admin, {
      clientId: opts.clientId,
      serviceMonth: month,
      driveFileId: uploaded.fileId,
      driveFileName: uploaded.fileName,
    });
    return { attempted: true, rebuilt: true, templateMissing: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/Official GVRA template missing/i.test(message)) {
      return { attempted: true, rebuilt: false, templateMissing: true, error: message };
    }
    return { attempted: true, rebuilt: false, templateMissing: false, error: message };
  }
}
