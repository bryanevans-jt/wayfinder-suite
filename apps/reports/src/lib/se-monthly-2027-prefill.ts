import type { SupabaseClient } from "@supabase/supabase-js";
import { formatAuthorizationHoursAmount } from "@wayfinder/supabase/authorization-billed-hours";
import {
  authorizationForServiceMonth,
  loadAuthorizationBilledHoursForPeriod,
  loadClientAuthorizations,
  resolveAuthorizationNumberForReport,
} from "@wayfinder/supabase/client-authorizations";
import { IJP_GVRA_REPORT_ALLOWANCE_HOURS } from "@wayfinder/supabase/authorization-warnings-shared";
import { formatIjpListHours } from "@wayfinder/supabase/ijp-billing-settings";
import {
  employerEngagementFormKey,
  formatDisplayDate,
} from "@wayfinder/gvra-se-pdf/fields";
import {
  computeSeTimesheetTotals,
  gvraSeDatesOfServiceFromMonthKey,
  sourceEntriesToReviewRows,
} from "@/lib/gvra-se-timesheet-autofill";
import {
  buildJobDevelopmentContactRows,
  buildJobDevelopmentFromContactLogs,
  type JobDevelopmentContactRow,
} from "@/lib/job-development-prefill";
import { loadSeTimesheetSourceEntriesForClientMonth } from "@/lib/reports-es-time-load";

async function gvraReportingGrantedForMonth(
  admin: SupabaseClient,
  clientId: string,
  monthKey: string
): Promise<boolean> {
  const { data, error } = await admin
    .from("gvra_monthly_allowance_grants")
    .select("id")
    .eq("client_id", clientId)
    .eq("service_month", `${monthKey}-01`)
    .limit(1);
  if (error) return false;
  return (data ?? []).length > 0;
}

function mapContactsToEmployerEngagementRows(
  contacts: JobDevelopmentContactRow[]
): Record<string, string> {
  const out: Record<string, string> = {};
  contacts.slice(0, 8).forEach((row, idx) => {
    const n = idx + 1;
    out[employerEngagementFormKey(n, "date")] = formatDisplayDate(row.rdate);
    out[employerEngagementFormKey(n, "business")] = row.business;
    out[employerEngagementFormKey(n, "contactPerson")] = row.contact;
    out[employerEngagementFormKey(n, "infoLearned")] = row.results;
  });
  return out;
}

export async function buildSeMonthly2027WayfinderPrefill(
  admin: SupabaseClient,
  opts: { clientId: string; monthKey: string; clientAuthorizationNumber?: string | null }
): Promise<Record<string, unknown>> {
  const monthKey = opts.monthKey.trim().slice(0, 7);

  const [entries, jobDevelopmentContacts, jobDevelopment, historyRows, clientRow, gvraGrant] =
    await Promise.all([
      loadSeTimesheetSourceEntriesForClientMonth(admin, opts.clientId, monthKey),
      buildJobDevelopmentContactRows(admin, opts.clientId, monthKey),
      buildJobDevelopmentFromContactLogs(admin, opts.clientId, monthKey),
      loadClientAuthorizations(admin, opts.clientId).catch(() => []),
      admin
        .from("clients")
        .select("authorization_number, current_stage_id")
        .eq("id", opts.clientId)
        .maybeSingle(),
      gvraReportingGrantedForMonth(admin, opts.clientId, monthKey),
    ]);

  let stageTitle = "";
  const stageId = (clientRow.data?.current_stage_id as string | null) ?? null;
  if (stageId) {
    const { data: stage } = await admin
      .from("service_milestones")
      .select("title")
      .eq("id", stageId)
      .maybeSingle();
    stageTitle = (stage?.title as string | null)?.trim() ?? "";
  }

  const reviewTotals = computeSeTimesheetTotals(sourceEntriesToReviewRows(entries));

  let totalBillableHours = reviewTotals.grandTotalHours;
  if (gvraGrant) {
    const withAllowance =
      Math.round(
        (Number(reviewTotals.grandTotalHours) + IJP_GVRA_REPORT_ALLOWANCE_HOURS) * 2
      ) / 2;
    totalBillableHours = formatIjpListHours(withAllowance);
  }

  const authForMonth = authorizationForServiceMonth(historyRows, monthKey);
  const currentAuthNumber = resolveAuthorizationNumberForReport({
    historyRows,
    serviceMonth: monthKey,
    clientAuthorizationNumber:
      opts.clientAuthorizationNumber ??
      (clientRow.data?.authorization_number as string | null) ??
      null,
  });

  let remainingHours = "";
  if (authForMonth?.authorized_hours != null) {
    const { billedHours } = await loadAuthorizationBilledHoursForPeriod(admin, {
      clientId: opts.clientId,
      startDate: authForMonth.start_date,
      endDate: authForMonth.end_date,
    });
    const remaining =
      Math.round((Number(authForMonth.authorized_hours) - billedHours) * 2) / 2;
    remainingHours = formatAuthorizationHoursAmount(remaining);
  }

  return {
    dateRangeCovers: gvraSeDatesOfServiceFromMonthKey(monthKey),
    dateReportSubmitted: new Date().toISOString().slice(0, 10),
    totalBillableHours,
    directHours: reviewTotals.directHours,
    hoursOfCoaching: reviewTotals.directHours,
    indirectHours: reviewTotals.indirectHours,
    remainingHours,
    currentAuthNumber,
    currentSePhase: stageTitle,
    jobDevelopment,
    jobDevelopmentContacts,
    ...mapContactsToEmployerEngagementRows(jobDevelopmentContacts),
  };
}