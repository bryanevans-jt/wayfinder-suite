import type { SupabaseClient } from "@supabase/supabase-js";
import {
  loadClientAuthorizations,
  resolveAuthorizationNumberForReport,
} from "@wayfinder/supabase/client-authorizations";
import { loadSeTimesheetSignature } from "@wayfinder/supabase/gvra-se-timesheet-signatures";
import {
  gvraSeDatesOfServiceFromMonthKey,
  sourceEntriesToReviewRows,
} from "@/lib/gvra-se-timesheet-autofill";
import { loadGvraSeContactLogExtrasByIds } from "@/lib/gvra-se-timesheet-contact-logs";
import {
  loadClientAssignedSpecialistName,
  loadSeTimesheetSourceEntriesForClientMonth,
} from "@/lib/reports-es-time-load";

export const GVRA_SE_PROVIDER_NAME = "Joshua Tree Service Group";

export async function buildSeTimesheetPrefill(
  admin: SupabaseClient,
  opts: { clientId: string; clientName: string; monthKey: string }
) {
  const monthKey = opts.monthKey.trim().slice(0, 7);
  const entries = await loadSeTimesheetSourceEntriesForClientMonth(
    admin,
    opts.clientId,
    monthKey
  );

  const logIds = entries
    .filter((e) => e.linked_source_type === "contact_log" && e.linked_source_id)
    .map((e) => e.linked_source_id as string);

  const [contactByLogId, signatureRow, specialistName, authContext] = await Promise.all([
    loadGvraSeContactLogExtrasByIds(admin, logIds),
    loadSeTimesheetSignature(admin, opts.clientId, `${monthKey}-01`).catch(() => null),
    loadClientAssignedSpecialistName(admin, opts.clientId),
    admin
      .from("clients")
      .select("authorization_number")
      .eq("id", opts.clientId)
      .maybeSingle(),
  ]);

  const historyRows = await loadClientAuthorizations(admin, opts.clientId).catch(() => []);
  const vrAuthorization = resolveAuthorizationNumberForReport({
    historyRows,
    serviceMonth: monthKey,
    clientAuthorizationNumber:
      (authContext.data?.authorization_number as string | null | undefined) ?? null,
  });

  const reviewRows = sourceEntriesToReviewRows(entries, contactByLogId);

  return {
    participantName: opts.clientName,
    providerName: GVRA_SE_PROVIDER_NAME,
    specialistName,
    vrAuthorization,
    datesOfService: gvraSeDatesOfServiceFromMonthKey(monthKey),
    month: monthKey,
    entries: reviewRows,
    signatures: signatureRow
      ? {
          hasParticipant: Boolean(signatureRow.participant_signature_data_url),
          hasGuardian: Boolean(signatureRow.guardian_signature_data_url),
        }
      : { hasParticipant: false, hasGuardian: false },
  };
}