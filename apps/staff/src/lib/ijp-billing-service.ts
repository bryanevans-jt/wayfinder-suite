import { Readable } from "stream";
import { google } from "googleapis";
import {
  clientDisplayName,
  clientDisplayNameFromRosterAndProfile,
} from "@wayfinder/branding";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { IjpBillingSettingsRow } from "@wayfinder/supabase/ijp-billing-settings";
import {
  buildIjpAttestationPlaceholders,
  buildIjpInvoiceHeaderPlaceholders,
  buildIjpInvoiceLineItems,
  ensureSingleGvraAllowanceLine,
  ijpInvoiceLinesHaveBillableHours,
  isGvraAllowanceIjpLine,
  isIjpInvoiceEligibleForDraftLineRefresh,
  mergeIjpInvoiceLinesWithManual,
  omitSyntheticGvraAllowanceLines,
  recalcLineAmount,
  sumIjpLineItems,
  type IjpInvoiceLineItem,
} from "@wayfinder/supabase/ijp-billing-lines";
import {
  clientHasUnbilledIjpBillableHoursInMonth,
  serviceMonthLabel,
  serviceMonthEndYmd,
  serviceMonthStartFromYmd,
} from "@wayfinder/supabase/ijp-billing-eligibility";
import { getGoogleAuth } from "@/lib/google-mail";
import { sanitizeDriveName, uploadPreEtsFileToDrive } from "@/lib/pre-ets-drive";
import {
  exportIjpAttestationPdf,
  exportIjpInvoicePdf,
  mergePdfBuffers,
} from "@/lib/ijp-billing-doc-pdf";
import { loadStaffNameById } from "@/lib/staff-names";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";

function monthFolderSegments(monthStart: string): { year: string; monthKey: string } {
  const [y, m] = monthStart.split("-");
  return { year: y, monthKey: `${y}-${m}` };
}

/** Prefer clients.full_name, then linked profile name fields, then email. */
async function resolveIjpClientDisplayName(
  admin: SupabaseClient,
  clientId: string
): Promise<string> {
  const { data: client } = await admin
    .from("clients")
    .select("full_name, contact_email, user_id, profile_id, id")
    .eq("id", clientId)
    .maybeSingle();
  if (!client) return clientDisplayName({ id: clientId });

  const profileIds = [client.user_id, client.profile_id].filter(
    (id): id is string => Boolean(id)
  );
  let profile: {
    full_name: string | null;
    first_name: string | null;
    last_name: string | null;
  } | null = null;
  if (profileIds.length > 0) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, full_name, first_name, last_name")
      .in("id", profileIds);
    profile =
      (profiles ?? []).find((p) => p.id === client.user_id) ??
      (profiles ?? []).find((p) => p.id === client.profile_id) ??
      null;
  }
  return clientDisplayNameFromRosterAndProfile(client, profile);
}

async function resolveLeafFolder(rootId: string, monthStart: string): Promise<string> {
  const auth = await getGoogleAuth();
  const drive = google.drive({ version: "v3", auth });
  const { year, monthKey } = monthFolderSegments(monthStart);

  async function ensure(parent: string, name: string): Promise<string> {
    const listed = await drive.files.list({
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
      corpora: "allDrives",
      q: `'${parent}' in parents and mimeType='application/vnd.google-apps.folder' and name='${name}' and trashed=false`,
      fields: "files(id)",
      pageSize: 1,
    });
    const existing = listed.data.files?.[0]?.id;
    if (existing) return existing;
    const created = await drive.files.create({
      supportsAllDrives: true,
      requestBody: {
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parent],
      },
      fields: "id",
    });
    if (!created.data.id) throw new Error(`Could not create folder ${name}`);
    return created.data.id;
  }

  const yearId = await ensure(rootId, year);
  return ensure(yearId, monthKey);
}

export function driveFoldersForRun(
  settings: IjpBillingSettingsRow,
  isTest: boolean
): { attestationRoot: string | null; invoiceRoot: string | null } {
  if (isTest) {
    return {
      attestationRoot: settings.drive_test_attestation_folder_id,
      invoiceRoot: settings.drive_test_invoice_folder_id,
    };
  }
  return {
    attestationRoot: settings.drive_attestation_folder_id,
    invoiceRoot: settings.drive_invoice_folder_id,
  };
}

function formatInvoiceDateLabel(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`);
  return d.toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

export async function loadClientAuthNumber(
  admin: SupabaseClient,
  clientId: string,
  opts?: { serviceMonth?: string | null }
): Promise<string> {
  const { data } = await admin
    .from("clients")
    .select("authorization_number, full_name, contact_email, id")
    .eq("id", clientId)
    .maybeSingle();
  const clientAuth = ((data?.authorization_number as string) ?? "").trim();

  const { loadClientAuthorizations, resolveAuthorizationNumberForReport } = await import(
    "@wayfinder/supabase/client-authorizations"
  );
  let episodeAuth: string | null = null;
  try {
    const { data: episode } = await admin
      .from("service_episodes")
      .select("authorization_number")
      .eq("client_id", clientId)
      .maybeSingle();
    episodeAuth = (episode?.authorization_number as string | null) ?? null;
  } catch {
    episodeAuth = null;
  }

  const historyRows = await loadClientAuthorizations(admin, clientId).catch(() => []);
  return resolveAuthorizationNumberForReport({
    historyRows,
    serviceMonth: opts?.serviceMonth ?? null,
    episodeAuthorizationNumber: episodeAuth,
    clientAuthorizationNumber: clientAuth,
  });
}

export type IjpInvoiceLineSyncResult = {
  id: string;
  line_items: IjpInvoiceLineItem[];
  total_hours: number;
  total_amount_cents: number;
  approvedEntryCount: number;
  billableEntryCount: number;
  /** True when no billable hours were available and no invoice row was created. */
  empty?: boolean;
};

export const IJP_NOTHING_TO_BILL_MESSAGE =
  "No billable Individual Job Placement hours to invoice for this client and month.";

async function loadEsNameMapForClientMonth(
  admin: SupabaseClient,
  clientId: string,
  serviceMonth: string
): Promise<Map<string, string>> {
  const esIds = new Set<string>();

  const { data: assignments } = await admin
    .from("es_client_assignments")
    .select("es_user_id")
    .eq("client_id", clientId);
  for (const a of assignments ?? []) {
    if (a.es_user_id) esIds.add(a.es_user_id as string);
  }

  const { data: entries } = await admin
    .from("es_time_entries")
    .select("es_user_id")
    .eq("client_id", clientId)
    .gte("service_date", serviceMonth)
    .lte("service_date", serviceMonthEndYmd(serviceMonth));
  for (const e of entries ?? []) {
    if (e.es_user_id) esIds.add(e.es_user_id as string);
  }

  return loadStaffNameById(admin, [...esIds], "ES");
}

const UUID_ENTRY_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function realTimeEntryIdsFromLines(lines: IjpInvoiceLineItem[]): string[] {
  return [
    ...new Set(
      lines
        .map((line) => line.entryId)
        .filter((id): id is string => Boolean(id) && UUID_ENTRY_ID_RE.test(id))
    ),
  ];
}

/** Stamp time entries as billed on this invoice (idempotent; never steals other invoices). */
export async function markEsTimeEntriesBilledOnIjpInvoice(
  admin: SupabaseClient,
  opts: { invoiceId: string; entryIds: readonly string[]; billedAt?: string }
): Promise<number> {
  const ids = [...new Set(opts.entryIds.filter(Boolean))];
  if (ids.length === 0) return 0;
  const billedAt = opts.billedAt ?? new Date().toISOString();
  const { data, error } = await admin
    .from("es_time_entries")
    .update({
      ijp_billed_invoice_id: opts.invoiceId,
      ijp_billed_at: billedAt,
      updated_at: billedAt,
    })
    .in("id", ids)
    .is("ijp_billed_invoice_id", null)
    .select("id");
  if (error) throw new Error(error.message);
  // Also reaffirm entries already on this invoice (no-op for others).
  const { error: affirmErr } = await admin
    .from("es_time_entries")
    .update({
      ijp_billed_invoice_id: opts.invoiceId,
      ijp_billed_at: billedAt,
      updated_at: billedAt,
    })
    .in("id", ids)
    .eq("ijp_billed_invoice_id", opts.invoiceId);
  if (affirmErr) throw new Error(affirmErr.message);
  return (data ?? []).length;
}

async function monthHasGvraAllowanceOnOtherInvoice(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    monthStart: string;
    isTest: boolean;
    exceptInvoiceId?: string | null;
  }
): Promise<boolean> {
  const { data } = await admin
    .from("ijp_billing_invoices")
    .select("id, line_items")
    .eq("client_id", opts.clientId)
    .eq("service_month", opts.monthStart)
    .eq("is_test", opts.isTest);
  for (const row of data ?? []) {
    if (opts.exceptInvoiceId && row.id === opts.exceptInvoiceId) continue;
    const lines = (row.line_items as IjpInvoiceLineItem[] | null) ?? [];
    if (lines.some((line) => isGvraAllowanceIjpLine(line))) return true;
  }
  return false;
}

/** Rebuild invoice line items from ES time entries (same billable rules as timesheet) and persist. */
export async function syncIjpInvoiceLineItemsFromBillable(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    isTest: boolean;
    settings: IjpBillingSettingsRow;
    /** Target invoice; when omitted, uses/creates the unlocked draft for the month. */
    invoiceId?: string | null;
    /** Skip GVRA allotment line (supplemental invoices after the month allotment was billed). */
    skipGvraAllowance?: boolean;
  }
): Promise<IjpInvoiceLineSyncResult> {
  const monthStart = serviceMonthStartFromYmd(opts.serviceMonth);
  const authNumber = await loadClientAuthNumber(admin, opts.clientId, {
    serviceMonth: monthStart,
  });
  const esNameByUserId = await loadEsNameMapForClientMonth(
    admin,
    opts.clientId,
    monthStart
  );

  let invoiceId = opts.invoiceId ?? null;
  let existingLines: IjpInvoiceLineItem[] = [];

  if (invoiceId) {
    const { data: existing } = await admin
      .from("ijp_billing_invoices")
      .select("id, line_items")
      .eq("id", invoiceId)
      .maybeSingle();
    if (!existing?.id) {
      throw new Error("IJP invoice not found for sync.");
    }
    existingLines = (existing.line_items as IjpInvoiceLineItem[] | null) ?? [];
  } else {
    const unlocked = await findUnlockedIjpInvoiceForMonth(admin, {
      clientId: opts.clientId,
      serviceMonth: monthStart,
      isTest: opts.isTest,
    });
    if (unlocked) {
      invoiceId = unlocked.id;
      existingLines = unlocked.line_items;
    }
  }

  const creatingNew = !invoiceId;
  const built = await buildIjpInvoiceLineItems(admin, {
    clientId: opts.clientId,
    monthStart,
    authorizationNumber: authNumber,
    hourlyRateCents: opts.settings.hourly_rate_cents,
    esNameByUserId,
    invoiceId,
    excludeBilledOnOtherInvoices: true,
  });
  const merged = mergeIjpInvoiceLinesWithManual(built.lines, existingLines);
  const skipGvra =
    opts.skipGvraAllowance === true ||
    (await monthHasGvraAllowanceOnOtherInvoice(admin, {
      clientId: opts.clientId,
      monthStart,
      isTest: opts.isTest,
      exceptInvoiceId: invoiceId,
    }));
  // Keep ES-backed GVRA allowance entries; only omit synthetic gvra-allowance:* lines.
  const withGvra = skipGvra
    ? omitSyntheticGvraAllowanceLines(merged)
    : ensureSingleGvraAllowanceLine(merged, {
        clientId: opts.clientId,
        monthStart,
        authorization: authNumber,
        hourlyRateCents: opts.settings.hourly_rate_cents,
      });
  const lines = withGvra.map((line) =>
    recalcLineAmount(line, opts.settings.hourly_rate_cents)
  );
  const totals = sumIjpLineItems(lines, opts.settings.hourly_rate_cents);

  if (creatingNew && !ijpInvoiceLinesHaveBillableHours(lines)) {
    return {
      id: "",
      line_items: [],
      total_hours: 0,
      total_amount_cents: 0,
      approvedEntryCount: built.entryCount,
      billableEntryCount: built.billableEntryCount,
      empty: true,
    };
  }

  if (!invoiceId) {
    const { data: inserted, error: insertError } = await admin
      .from("ijp_billing_invoices")
      .insert({
        client_id: opts.clientId,
        service_month: monthStart,
        is_test: opts.isTest,
        authorization_number: authNumber || null,
        line_items: lines,
        total_hours: totals.totalHours,
        total_amount_cents: totals.totalAmountCents,
        missing_attestation: true,
      })
      .select("id")
      .maybeSingle();
    if (insertError || !inserted?.id) {
      throw new Error(insertError?.message ?? "Could not create IJP invoice row.");
    }
    invoiceId = inserted.id as string;
  } else {
    const { error } = await admin
      .from("ijp_billing_invoices")
      .update({
        authorization_number: authNumber || null,
        line_items: lines,
        total_hours: totals.totalHours,
        total_amount_cents: totals.totalAmountCents,
        updated_at: new Date().toISOString(),
      })
      .eq("id", invoiceId);
    if (error) throw new Error(error.message);
  }

  await markEsTimeEntriesBilledOnIjpInvoice(admin, {
    invoiceId,
    entryIds: realTimeEntryIdsFromLines(lines),
  });

  return {
    id: invoiceId,
    line_items: lines,
    total_hours: totals.totalHours,
    total_amount_cents: totals.totalAmountCents,
    approvedEntryCount: built.entryCount,
    billableEntryCount: built.billableEntryCount,
  };
}

async function findUnlockedIjpInvoiceForMonth(
  admin: SupabaseClient,
  opts: { clientId: string; serviceMonth: string; isTest: boolean }
): Promise<{ id: string; line_items: IjpInvoiceLineItem[] } | null> {
  const { data } = await admin
    .from("ijp_billing_invoices")
    .select("id, line_items, status, compiled_at, archived_at, created_at")
    .eq("client_id", opts.clientId)
    .eq("service_month", opts.serviceMonth)
    .eq("is_test", opts.isTest)
    .order("created_at", { ascending: true });

  for (const row of data ?? []) {
    if (
      !isIjpInvoiceLockedForMonthLineRefresh({
        status: row.status as string | null,
        compiled_at: row.compiled_at as string | null,
        archived_at: row.archived_at as string | null,
      })
    ) {
      return {
        id: row.id as string,
        line_items: (row.line_items as IjpInvoiceLineItem[]) ?? [],
      };
    }
  }
  return null;
}

/**
 * Locked for auto line refresh (Generate Month / cron):
 * - status `ready` or `archived`
 * - any row with `compiled_at` set (compiled draft PDF)
 * - any row with `archived_at` set
 * There is no separate submitted/paid status in schema; compiled + ready/archived
 * are treated as locked so we never rewrite finalized packets.
 */
export function isIjpInvoiceLockedForMonthLineRefresh(invoice: {
  status?: string | null;
  compiled_at?: string | null;
  archived_at?: string | null;
}): boolean {
  return !isIjpInvoiceEligibleForDraftLineRefresh(invoice);
}

export async function ensureIjpInvoiceRow(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    isTest: boolean;
    settings: IjpBillingSettingsRow;
    forceRefresh?: boolean;
    /** When true, rebuild lines for unlocked (draft, uncompiled, unarchived) rows. */
    refreshIfUnlocked?: boolean;
  }
): Promise<{
    id: string;
    line_items: IjpInvoiceLineItem[];
    refreshed: boolean;
    created: boolean;
    locked: boolean;
    empty?: boolean;
  }> {
  const monthStart = serviceMonthStartFromYmd(opts.serviceMonth);
  const unlocked = await findUnlockedIjpInvoiceForMonth(admin, {
    clientId: opts.clientId,
    serviceMonth: monthStart,
    isTest: opts.isTest,
  });

  if (opts.forceRefresh) {
    const synced = await syncIjpInvoiceLineItemsFromBillable(admin, {
      ...opts,
      invoiceId: unlocked?.id ?? null,
    });
    if (synced.empty) {
      return {
        id: unlocked?.id ?? "",
        line_items: unlocked?.line_items ?? [],
        refreshed: false,
        created: false,
        locked: Boolean(unlocked),
        empty: true,
      };
    }
    return {
      id: synced.id,
      line_items: synced.line_items,
      refreshed: true,
      created: !unlocked,
      locked: false,
    };
  }

  if (unlocked) {
    if (opts.refreshIfUnlocked) {
      const synced = await syncIjpInvoiceLineItemsFromBillable(admin, {
        ...opts,
        invoiceId: unlocked.id,
      });
      return {
        id: synced.id || unlocked.id,
        line_items: synced.empty ? unlocked.line_items : synced.line_items,
        refreshed: !synced.empty,
        created: false,
        locked: false,
        empty: synced.empty,
      };
    }
    return {
      id: unlocked.id,
      line_items: unlocked.line_items,
      refreshed: false,
      created: false,
      locked: false,
    };
  }

  // All existing invoices locked (or none). Create/sync only when unbilled IJP hours remain
  // (late entries after finalize → supplemental draft for the same service month).
  const hasUnbilled = await clientHasUnbilledIjpBillableHoursInMonth(
    admin,
    opts.clientId,
    monthStart
  );
  if (!hasUnbilled) {
    const { data: anyInvoice } = await admin
      .from("ijp_billing_invoices")
      .select("id, line_items, status, compiled_at, archived_at")
      .eq("client_id", opts.clientId)
      .eq("service_month", monthStart)
      .eq("is_test", opts.isTest)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (anyInvoice?.id) {
      return {
        id: anyInvoice.id as string,
        line_items: (anyInvoice.line_items as IjpInvoiceLineItem[]) ?? [],
        refreshed: false,
        created: false,
        locked: true,
      };
    }
  }

  const synced = await syncIjpInvoiceLineItemsFromBillable(admin, {
    ...opts,
    invoiceId: null,
    skipGvraAllowance: Boolean(
      (
        await admin
          .from("ijp_billing_invoices")
          .select("id")
          .eq("client_id", opts.clientId)
          .eq("service_month", monthStart)
          .eq("is_test", opts.isTest)
          .limit(1)
      ).data?.length
    ),
  });
  if (synced.empty || !synced.id) {
    return {
      id: "",
      line_items: [],
      refreshed: false,
      created: false,
      locked: false,
      empty: true,
    };
  }
  return {
    id: synced.id,
    line_items: synced.line_items,
    refreshed: false,
    created: true,
    locked: false,
  };
}

export type IjpDraftMonthRefreshResult = {
  month: string;
  refreshed: number;
  skippedManual: number;
  skippedIneligible: number;
  errors: Array<{ invoiceId: string; clientId: string; error: string }>;
};

/**
 * Rebuild line items from billable ES time for draft, non-compiled, non-archived
 * invoices in a single service month. Manual invoice-only lines and hour
 * overrides are preserved via merge. Does not touch other months.
 */
export async function refreshDraftIjpInvoiceLinesForMonth(
  admin: SupabaseClient,
  opts: {
    serviceMonth: string;
    isTest: boolean;
    settings: IjpBillingSettingsRow;
  }
): Promise<IjpDraftMonthRefreshResult> {
  const monthStart = serviceMonthStartFromYmd(opts.serviceMonth);
  const { data: rows, error } = await admin
    .from("ijp_billing_invoices")
    .select("id, client_id, status, compiled_at, archived_at, line_items")
    .eq("service_month", monthStart)
    .eq("is_test", opts.isTest);

  if (error) throw new Error(error.message);

  let refreshed = 0;
  const skippedManual = 0;
  let skippedIneligible = 0;
  const errors: IjpDraftMonthRefreshResult["errors"] = [];

  for (const row of rows ?? []) {
    const invoiceId = row.id as string;
    const clientId = row.client_id as string;
    const lineItems = (row.line_items as IjpInvoiceLineItem[]) ?? [];
    if (
      !isIjpInvoiceEligibleForDraftLineRefresh({
        status: row.status as string,
        compiled_at: row.compiled_at as string | null,
        archived_at: row.archived_at as string | null,
        line_items: lineItems,
      })
    ) {
      skippedIneligible += 1;
      continue;
    }

    try {
      await syncIjpInvoiceLineItemsFromBillable(admin, {
        clientId,
        serviceMonth: monthStart,
        isTest: opts.isTest,
        settings: opts.settings,
      });
      refreshed += 1;
    } catch (e) {
      errors.push({
        invoiceId,
        clientId,
        error: e instanceof Error ? e.message : "Refresh failed.",
      });
    }
  }

  return {
    month: monthStart,
    refreshed,
    skippedManual,
    skippedIneligible,
    errors,
  };
}

export async function previewIjpAttestationPdf(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    settings: IjpBillingSettingsRow;
    signatureDataUrl?: string | null;
    facilitatorName?: string;
    isTest?: boolean;
  }
): Promise<Uint8Array> {
  const authNumber = await loadClientAuthNumber(admin, opts.clientId, {
    serviceMonth: opts.serviceMonth,
  });
  const { data: invoice } = await admin
    .from("ijp_billing_invoices")
    .select("provider_invoice_number, invoice_date")
    .eq("client_id", opts.clientId)
    .eq("service_month", opts.serviceMonth)
    .eq("is_test", Boolean(opts.isTest))
    .maybeSingle();

  const invoiceDate =
    (invoice?.invoice_date as string) ??
    localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);

  const attestationTemplateId =
    opts.settings.template_attestation_doc_id?.trim() ||
    "1r8ekYATmXRbfAxNOQJd_sWJwbprUU9A17Gou7fKvVHE";

  const name = await resolveIjpClientDisplayName(admin, opts.clientId);

  return exportIjpAttestationPdf({
    templateDocId: attestationTemplateId,
    tempName: `IJP Attestation Preview ${name} ${opts.serviceMonth}`,
    placeholders: buildIjpAttestationPlaceholders({
      attestationProviderName: opts.facilitatorName?.trim() || "Preview facilitator",
      providerInvoiceNumber: (invoice?.provider_invoice_number as string) ?? "",
      authorizationNumber: authNumber,
      attestationDate: formatInvoiceDateLabel(invoiceDate),
    }),
    signatureDataUrl: opts.signatureDataUrl,
    signatureFolderId: opts.settings.drive_signature_temp_folder_id,
  });
}

export async function compileIjpInvoicePdf(
  admin: SupabaseClient,
  invoiceId: string,
  settings: IjpBillingSettingsRow
): Promise<{ invoiceOnlyFileId: string; fileName: string }> {
  const { data: invoice } = await admin
    .from("ijp_billing_invoices")
    .select("*")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!invoice) throw new Error("Invoice not found.");

  const existingLines = (invoice.line_items as IjpInvoiceLineItem[] | null) ?? [];
  if (!ijpInvoiceLinesHaveBillableHours(existingLines)) {
    throw new Error("Cannot compile an invoice with 0 billable hours.");
  }

  const isTest = invoice.is_test as boolean;
  const folders = driveFoldersForRun(settings, isTest);
  if (!folders.invoiceRoot) {
    throw new Error("Invoice Drive folder is not configured.");
  }

  const name = await resolveIjpClientDisplayName(admin, invoice.client_id as string);

  const monthStart = invoice.service_month as string;
  const invoiceDate =
    (invoice.invoice_date as string) ??
    localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);

  const lines = ((invoice.line_items as IjpInvoiceLineItem[]) ?? []).map((line) =>
    recalcLineAmount(line, settings.hourly_rate_cents)
  );
  const totals = sumIjpLineItems(lines, settings.hourly_rate_cents);
  const instructors = [...new Set(lines.map((l) => l.instructorName).filter(Boolean))].join(", ");

  const templateId =
    settings.template_invoice_doc_id?.trim() || "1mm4mg-6usruEv6E6lZEV6Y3o0IuuKw_rACaoXX08G-g";

  const pdf = await exportIjpInvoicePdf({
    templateDocId: templateId,
    tempName: `IJP Invoice ${name} ${monthStart}`,
    headerPlaceholders: buildIjpInvoiceHeaderPlaceholders({
      invoiceDate: formatInvoiceDateLabel(invoiceDate),
      providerName: settings.provider_name,
      remitAddress: settings.remit_address,
      providerInvoiceNumber: (invoice.provider_invoice_number as string) ?? "",
      authorizationNumber: (invoice.authorization_number as string) ?? "",
      clientName: name,
      serviceMonth: monthStart,
      serviceMonthLabel: serviceMonthLabel(monthStart),
      hourlyRateCents: settings.hourly_rate_cents,
      totalHours: totals.totalHours,
      totalAmountCents: totals.totalAmountCents,
      instructorFacilitatorSummary: instructors,
    }),
    lines,
    signatureFolderId: settings.drive_signature_temp_folder_id,
  });

  const folderId = await resolveLeafFolder(folders.invoiceRoot, monthStart);
  const fileName = `${sanitizeDriveName(name)} - IJP Invoice - ${monthFolderSegments(monthStart).monthKey}.pdf`;
  const uploaded = await uploadPreEtsFileToDrive({
    folderId,
    fileName,
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf),
  });

  await admin
    .from("ijp_billing_invoices")
    .update({
      line_items: lines,
      total_hours: totals.totalHours,
      total_amount_cents: totals.totalAmountCents,
      invoice_date: invoiceDate,
      invoice_only_drive_file_id: uploaded.fileId,
      compiled_at: new Date().toISOString(),
      needs_rebuild: false,
      updated_at: new Date().toISOString(),
    })
    .eq("id", invoiceId);

  return { invoiceOnlyFileId: uploaded.fileId, fileName: uploaded.fileName };
}

export async function regenerateIjpAttestationPdfIfStored(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    isTest: boolean;
    settings: IjpBillingSettingsRow;
    facilitatorName: string;
  }
): Promise<boolean> {
  const { data: att } = await admin
    .from("ijp_monthly_attestations")
    .select("capture_method, signature_data_url, captured_by")
    .eq("client_id", opts.clientId)
    .eq("service_month", opts.serviceMonth)
    .eq("is_test", opts.isTest)
    .maybeSingle();

  if (!att || att.capture_method !== "digital" || !att.signature_data_url || !att.captured_by) {
    return false;
  }

  await saveIjpAttestation(admin, {
    clientId: opts.clientId,
    serviceMonth: opts.serviceMonth,
    isTest: opts.isTest,
    settings: opts.settings,
    signatureDataUrl: att.signature_data_url as string,
    capturedBy: att.captured_by as string,
    facilitatorName: opts.facilitatorName,
    captureMethod: "digital",
    skipResolveAlerts: true,
  });
  return true;
}

export async function saveIjpAttestation(
  admin: SupabaseClient,
  opts: {
    clientId: string;
    serviceMonth: string;
    isTest: boolean;
    settings: IjpBillingSettingsRow;
    signatureDataUrl?: string | null;
    uploadPdfBase64?: string | null;
    uploadImageBase64?: string | null;
    uploadMimeType?: string | null;
    capturedBy: string;
    facilitatorName: string;
    captureMethod: "digital" | "upload";
    skipResolveAlerts?: boolean;
  }
): Promise<{ attestationFileId: string; fileName: string }> {
  const folders = driveFoldersForRun(opts.settings, opts.isTest);
  if (!folders.attestationRoot) {
    throw new Error("Attestation Drive folder is not configured.");
  }

  const authNumber = await loadClientAuthNumber(admin, opts.clientId, {
    serviceMonth: opts.serviceMonth,
  });
  const name = await resolveIjpClientDisplayName(admin, opts.clientId);

  const { data: invoice } = await admin
    .from("ijp_billing_invoices")
    .select("provider_invoice_number, invoice_date")
    .eq("client_id", opts.clientId)
    .eq("service_month", opts.serviceMonth)
    .eq("is_test", opts.isTest)
    .maybeSingle();

  const invoiceDate =
    (invoice?.invoice_date as string) ??
    localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);

  const attestationTemplateId =
    opts.settings.template_attestation_doc_id?.trim() ||
    "1r8ekYATmXRbfAxNOQJd_sWJwbprUU9A17Gou7fKvVHE";

  let pdf: Uint8Array;
  if (opts.uploadPdfBase64 || opts.uploadImageBase64) {
    const { decodeUploadPayload } = await import("@/lib/ijp-image-pdf");
    pdf = await decodeUploadPayload({
      uploadPdfBase64: opts.uploadPdfBase64,
      uploadImageBase64: opts.uploadImageBase64,
      uploadMimeType: opts.uploadMimeType,
    });
  } else {
    pdf = await exportIjpAttestationPdf({
      templateDocId: attestationTemplateId,
      tempName: `IJP Attestation ${name} ${opts.serviceMonth}`,
      placeholders: buildIjpAttestationPlaceholders({
        attestationProviderName: opts.facilitatorName,
        providerInvoiceNumber: (invoice?.provider_invoice_number as string) ?? "",
        authorizationNumber: authNumber,
        attestationDate: formatInvoiceDateLabel(invoiceDate),
      }),
      signatureDataUrl: opts.signatureDataUrl,
      signatureFolderId: opts.settings.drive_signature_temp_folder_id,
    });
  }

  const folderId = await resolveLeafFolder(folders.attestationRoot, opts.serviceMonth);
  const fileName = `IJP Attestation - ${sanitizeDriveName(name)} - ${monthFolderSegments(opts.serviceMonth).monthKey}.pdf`;
  const uploaded = await uploadPreEtsFileToDrive({
    folderId,
    fileName,
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf),
  });

  const { data: priorAttestation } = await admin
    .from("ijp_monthly_attestations")
    .select(
      "attestation_drive_file_id, attestation_drive_file_name, capture_method, captured_by, captured_at"
    )
    .eq("client_id", opts.clientId)
    .eq("service_month", opts.serviceMonth)
    .eq("is_test", opts.isTest)
    .maybeSingle();

  if (priorAttestation?.attestation_drive_file_id) {
    await admin.from("ijp_attestation_history").insert({
      client_id: opts.clientId,
      service_month: opts.serviceMonth,
      is_test: opts.isTest,
      attestation_drive_file_id: priorAttestation.attestation_drive_file_id as string,
      attestation_drive_file_name:
        (priorAttestation.attestation_drive_file_name as string | null) ?? null,
      capture_method: priorAttestation.capture_method as "digital" | "upload",
      captured_by: (priorAttestation.captured_by as string | null) ?? null,
      captured_at: (priorAttestation.captured_at as string | null) ?? null,
      superseded_by: opts.capturedBy,
    });
  }

  await admin.from("ijp_monthly_attestations").upsert(
    {
      client_id: opts.clientId,
      service_month: opts.serviceMonth,
      is_test: opts.isTest,
      attestation_drive_file_id: uploaded.fileId,
      attestation_drive_file_name: uploaded.fileName,
      captured_by: opts.capturedBy,
      facilitator_name: opts.facilitatorName,
      capture_method: opts.captureMethod,
      signature_data_url:
        opts.captureMethod === "digital" && opts.signatureDataUrl ? opts.signatureDataUrl : null,
      captured_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "client_id,service_month,is_test" }
  );

  if (!opts.isTest && !opts.skipResolveAlerts) {
    await admin
      .from("ijp_billing_invoices")
      .update({ missing_attestation: false, updated_at: new Date().toISOString() })
      .eq("client_id", opts.clientId)
      .eq("service_month", opts.serviceMonth)
      .eq("is_test", false);

    await admin
      .from("report_dashboard_alerts")
      .update({ resolved_at: new Date().toISOString() })
      .eq("wayfinder_client_id", opts.clientId)
      .eq("reporting_month", opts.serviceMonth)
      .eq("report_type_slug", "ijp_attestation")
      .is("resolved_at", null);
  }

  return { attestationFileId: uploaded.fileId, fileName: uploaded.fileName };
}

export async function archiveCombinedIjpPacket(
  admin: SupabaseClient,
  invoiceId: string,
  settings: IjpBillingSettingsRow
): Promise<{ combinedFileId: string }> {
  const { data: invoice } = await admin
    .from("ijp_billing_invoices")
    .select("*")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!invoice) throw new Error("Invoice not found.");

  const isTest = invoice.is_test as boolean;
  const monthStart = invoice.service_month as string;

  let invoicePdf: Uint8Array | null = null;
  if (invoice.invoice_only_drive_file_id) {
    const auth = await getGoogleAuth();
    const drive = google.drive({ version: "v3", auth });
    const res = await drive.files.get(
      {
        supportsAllDrives: true,
        fileId: invoice.invoice_only_drive_file_id as string,
        alt: "media",
      },
      { responseType: "arraybuffer" }
    );
    invoicePdf = new Uint8Array(res.data as ArrayBuffer);
  } else {
    const compiled = await compileIjpInvoicePdf(admin, invoiceId, settings);
    const auth = await getGoogleAuth();
    const drive = google.drive({ version: "v3", auth });
    const res = await drive.files.get(
      { supportsAllDrives: true, fileId: compiled.invoiceOnlyFileId, alt: "media" },
      { responseType: "arraybuffer" }
    );
    invoicePdf = new Uint8Array(res.data as ArrayBuffer);
  }

  const { data: att } = await admin
    .from("ijp_monthly_attestations")
    .select("attestation_drive_file_id")
    .eq("client_id", invoice.client_id)
    .eq("service_month", monthStart)
    .eq("is_test", isTest)
    .maybeSingle();

  let combined = invoicePdf;
  if (att?.attestation_drive_file_id) {
    const auth = await getGoogleAuth();
    const drive = google.drive({ version: "v3", auth });
    const res = await drive.files.get(
      {
        supportsAllDrives: true,
        fileId: att.attestation_drive_file_id as string,
        alt: "media",
      },
      { responseType: "arraybuffer" }
    );
    const attPdf = new Uint8Array(res.data as ArrayBuffer);
    combined = await mergePdfBuffers(invoicePdf, attPdf);
  }

  const folders = driveFoldersForRun(settings, isTest);
  if (!folders.invoiceRoot) throw new Error("Invoice Drive folder is not configured.");

  const name = await resolveIjpClientDisplayName(admin, invoice.client_id as string);

  const folderId = await resolveLeafFolder(folders.invoiceRoot, monthStart);
  const fileName = `${sanitizeDriveName(name)} - IJP Invoice - ${monthFolderSegments(monthStart).monthKey}.pdf`;
  const uploaded = await uploadPreEtsFileToDrive({
    folderId,
    fileName,
    mimeType: "application/pdf",
    buffer: Buffer.from(combined),
  });

  await admin
    .from("ijp_billing_invoices")
    .update({
      status: "archived",
      combined_drive_file_id: uploaded.fileId,
      archived_at: new Date().toISOString(),
      missing_attestation: !att?.attestation_drive_file_id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", invoiceId);

  return { combinedFileId: uploaded.fileId };
}
