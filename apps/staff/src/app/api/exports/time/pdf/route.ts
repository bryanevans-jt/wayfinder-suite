import {
  buildRoutedClientTimesheetPdf,
  groupApprovedClientEntries,
  resolveTimesheetGroupServiceName,
} from "@/lib/timesheet-pdf";
import { isGvraSeTimesheetTemplateMissingError } from "@/lib/gvra-se-timesheet-pdf";
import { loadGvraSeContactLogExtrasByIds } from "@/lib/gvra-se-timesheet-contact-logs";
import {
  calendarMonthBoundsFromKey,
  currentMonthKey,
  loadClientAssignedSpecialistName,
  loadEsTimeEntriesForClientMonth,
  loadEsTimeEntriesForMonth,
  loadEsTimeEntriesForWeek,
  monthLabelFromKey,
} from "@/lib/es-time-data";
import { shouldLoadClientScopedMonthEntriesForGvraSePdf } from "@/lib/gvra-se-timesheet-pdf";
import {
  loadClientAuthorizations,
  resolveAuthorizationNumberForReport,
} from "@wayfinder/supabase/client-authorizations";
import { loadClientDisplayNameById } from "@/lib/client-display-names";
import { createServiceRoleClient } from "@wayfinder/supabase/admin-server";
import { weekEndSaturday, weekStartSunday } from "@wayfinder/supabase/es-time-tracking";
import { respondWithLoggedError } from "@wayfinder/supabase/error-log";
import { getAppSession } from "@wayfinder/supabase/preview-server";
import {
  isAdminTierRole,
  isFieldSpecialistRole,
  isSupervisorRole,
} from "@wayfinder/supabase/roles";
import { shouldUseGvraSeTimesheetPdfLayout } from "@wayfinder/supabase/gvra-se-timesheet-signatures";
import { loadSeTimesheetSignature } from "@wayfinder/supabase/gvra-se-timesheet-signatures";
import path from "node:path";
import { NextResponse } from "next/server";
import { supervisorCanAccessEs } from "@/lib/supervisor-client-scope";
import type { EsTimeEntryRow } from "@/lib/es-time-data";

async function loadGvraSeVrAuthorizationForMonth(
  admin: ReturnType<typeof createServiceRoleClient>,
  clientId: string,
  monthKey: string
): Promise<string> {
  const [{ data: clientRow }, historyRows] = await Promise.all([
    admin
      .from("clients")
      .select("authorization_number")
      .eq("id", clientId)
      .maybeSingle(),
    loadClientAuthorizations(admin, clientId).catch(() => []),
  ]);
  return resolveAuthorizationNumberForReport({
    historyRows,
    serviceMonth: monthKey,
    clientAuthorizationNumber: (clientRow?.authorization_number as string | null) ?? null,
  });
}

async function seTimesheetExtrasForGroup(
  admin: ReturnType<typeof createServiceRoleClient>,
  group: { clientId: string; entries: EsTimeEntryRow[]; serviceName?: string | null },
  monthKey: string,
  /** Fallback specialist name for non-GVRA layouts. */
  fallbackEsName: string
) {
  const serviceName =
    group.serviceName ?? resolveTimesheetGroupServiceName(group.entries);
  if (!shouldUseGvraSeTimesheetPdfLayout({ serviceName, monthKey })) {
    return {
      useGvraLayout: false as const,
      contactByLogId: undefined,
      signatures: undefined,
      esNameForPdf: fallbackEsName,
      vrAuthorization: undefined as string | undefined,
    };
  }

  const logIds = group.entries
    .filter((e) => e.linked_source_type === "contact_log" && e.linked_source_id)
    .map((e) => e.linked_source_id!) as string[];
  const [contactByLogId, sig, assignedSpecialistName, vrAuthorization] = await Promise.all([
    loadGvraSeContactLogExtrasByIds(admin, logIds),
    loadSeTimesheetSignature(admin, group.clientId, `${monthKey}-01`).catch(() => null),
    loadClientAssignedSpecialistName(admin, group.clientId),
    loadGvraSeVrAuthorizationForMonth(admin, group.clientId, monthKey),
  ]);

  return {
    useGvraLayout: true as const,
    contactByLogId,
    signatures: sig
      ? {
          participantDataUrl: sig.participant_signature_data_url,
          participantSignedAt: sig.participant_signed_at,
          guardianDataUrl: sig.guardian_signature_data_url,
          guardianSignedAt: sig.guardian_signed_at,
        }
      : undefined,
    esNameForPdf: assignedSpecialistName,
    vrAuthorization,
  };
}

async function clientCurrentServiceDisplayName(
  admin: ReturnType<typeof createServiceRoleClient>,
  clientId: string
): Promise<string | null> {
  const { data } = await admin
    .from("clients")
    .select("services(name)")
    .eq("id", clientId)
    .maybeSingle();
  const services = data?.services as { name?: string } | { name?: string }[] | null | undefined;
  const row = Array.isArray(services) ? services[0] : services;
  const name = (row?.name ?? "").trim();
  return name || null;
}

async function resolveClientTimesheetGroupForPdf(
  admin: ReturnType<typeof createServiceRoleClient>,
  opts: {
    requestedClientId: string;
    monthKey: string;
    useMonthExport: boolean;
    esScopedGroups: ReturnType<typeof groupApprovedClientEntries>;
  }
): Promise<{ clientId: string; clientName: string; entries: EsTimeEntryRow[]; serviceName: string | null } | null> {
  const fromEs = opts.esScopedGroups.find((g) => g.clientId === opts.requestedClientId);
  let serviceNameHint =
    fromEs?.serviceName ?? resolveTimesheetGroupServiceName(fromEs?.entries ?? []);
  if (!serviceNameHint?.trim() && opts.useMonthExport) {
    serviceNameHint = (await clientCurrentServiceDisplayName(admin, opts.requestedClientId)) ?? "";
  }
  const clientScoped =
    opts.useMonthExport &&
    shouldLoadClientScopedMonthEntriesForGvraSePdf({
      clientId: opts.requestedClientId,
      serviceName: serviceNameHint,
      monthKey: opts.monthKey,
    });

  if (clientScoped) {
    const entries = await loadEsTimeEntriesForClientMonth(
      admin,
      opts.requestedClientId,
      opts.monthKey
    );
    if (entries.length === 0) return null;
    const nameById = await loadClientDisplayNameById(admin, [opts.requestedClientId]);
    return {
      clientId: opts.requestedClientId,
      clientName:
        entries.find((e) => e.client_name)?.client_name ??
        nameById.get(opts.requestedClientId) ??
        "Client",
      entries,
      serviceName:
        resolveTimesheetGroupServiceName(entries) || serviceNameHint || null,
    };
  }

  if (!fromEs) return null;
  return {
    clientId: fromEs.clientId,
    clientName: fromEs.clientName,
    entries: fromEs.entries,
    serviceName: fromEs.serviceName ?? resolveTimesheetGroupServiceName(fromEs.entries),
  };
}

export const runtime = "nodejs";

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

async function assertTimesheetExportAccess(
  session: NonNullable<Awaited<ReturnType<typeof getAppSession>>>,
  esUserId: string
) {
  const role = session.effectiveRole;
  const canAccess =
    isFieldSpecialistRole(role) ||
    isSupervisorRole(role) ||
    role === "accountant" ||
    isAdminTierRole(role);

  if (!canAccess) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (isFieldSpecialistRole(role) && esUserId !== session.effectiveUserId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createServiceRoleClient();

  if (isSupervisorRole(role) && !isAdminTierRole(role)) {
    const allowed = await supervisorCanAccessEs(admin, session.effectiveUserId, esUserId);
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  return admin;
}

export async function GET(request: Request) {
  const route = "api/exports/time/pdf";
  const session = await getAppSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const monthParam = url.searchParams.get("month")?.trim() ?? "";
  const weekParam = url.searchParams.get("week");
  const useMonth = MONTH_KEY_RE.test(monthParam);
  const monthKey = useMonth ? monthParam : currentMonthKey();
  const weekStart = weekStartSunday(weekParam ?? new Date());
  const weekEnd = weekEndSaturday(weekStart);
  const monthBounds = calendarMonthBoundsFromKey(monthKey);
  const useMonthExport = useMonth || !weekParam;
  const requestedEs = url.searchParams.get("es");
  const requestedClient = url.searchParams.get("client");
  let esUserId = session.effectiveUserId;

  if (requestedEs) {
    esUserId = requestedEs;
  } else if (!isFieldSpecialistRole(session.effectiveRole)) {
    return NextResponse.json({ error: "es query param required" }, { status: 400 });
  }

  const actor = { userId: session.effectiveUserId, userRole: session.effectiveRole };

  try {
    const adminOrResponse = await assertTimesheetExportAccess(session, esUserId);
    if (adminOrResponse instanceof NextResponse) {
      return adminOrResponse;
    }
    const admin = adminOrResponse;

    const entries = useMonth || !weekParam
      ? await loadEsTimeEntriesForMonth(admin, esUserId, monthKey)
      : await loadEsTimeEntriesForWeek(admin, esUserId, weekStart);
    const clientGroups = groupApprovedClientEntries(entries);

    if (clientGroups.length === 0) {
      return NextResponse.json(
        { error: useMonth || !weekParam ? "No client time entries for this month" : "No client time entries for this week" },
        { status: 404 }
      );
    }

    const { data: esProfile } = await admin
      .from("profiles")
      .select("full_name")
      .eq("id", esUserId)
      .maybeSingle();

    const esNameFromProfile =
      (esProfile?.full_name as string | null)?.trim() || "";
    // Generic vocational timesheet keeps a placeholder; GVRA SE uses blank when none.
    const esName = esNameFromProfile || "Employment Specialist";

    const periodStart = useMonth || !weekParam ? monthBounds.start : weekStart;
    const periodEnd = useMonth || !weekParam ? monthBounds.end : weekEnd;
    const periodFileStem = useMonth || !weekParam ? monthKey : weekStart;
    const periodLabel =
      useMonth || !weekParam
        ? `Month: ${monthLabelFromKey(monthKey)}`
        : undefined;

    const shared = {
      esName,
      weekStart: periodStart,
      weekEnd: periodEnd,
      periodLabel,
      fileStem: periodFileStem,
      monthKey: useMonth || !weekParam ? monthKey : periodStart.slice(0, 7),
      approvedAt: null as string | null,
      approvedByName: null as string | null,
      publicDir: path.join(process.cwd(), "public"),
    };

    try {
      if (requestedClient) {
        const group = await resolveClientTimesheetGroupForPdf(admin, {
          requestedClientId: requestedClient,
          monthKey,
          useMonthExport,
          esScopedGroups: clientGroups,
        });
        if (!group) {
          return NextResponse.json({ error: "No entries for this client" }, { status: 404 });
        }

        const extras = await seTimesheetExtrasForGroup(
          admin,
          group,
          shared.monthKey,
          esName
        );
        const pdfBytes = await buildRoutedClientTimesheetPdf({
          ...shared,
          esName: extras.useGvraLayout ? extras.esNameForPdf : shared.esName,
          clientName: group.clientName,
          entries: group.entries,
          serviceName: group.serviceName ?? resolveTimesheetGroupServiceName(group.entries),
          contactByLogId: extras.contactByLogId,
          signatures: extras.signatures,
          vrAuthorization: extras.vrAuthorization,
        });

        const safeClient = group.clientName.replace(/[<>:"/\\|?*]/g, "").trim() || "client";
        return new NextResponse(Buffer.from(pdfBytes), {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="timesheet-${safeClient}-${periodFileStem}.pdf"`,
          },
        });
      }

      if (clientGroups.length === 1) {
        const group = clientGroups[0]!;
        const extras = await seTimesheetExtrasForGroup(
          admin,
          group,
          shared.monthKey,
          esName
        );
        const pdfBytes = await buildRoutedClientTimesheetPdf({
          ...shared,
          esName: extras.useGvraLayout ? extras.esNameForPdf : shared.esName,
          clientName: group.clientName,
          entries: group.entries,
          serviceName: group.serviceName ?? resolveTimesheetGroupServiceName(group.entries),
          contactByLogId: extras.contactByLogId,
          signatures: extras.signatures,
          vrAuthorization: extras.vrAuthorization,
        });
        const safeClient = group.clientName.replace(/[<>:"/\\|?*]/g, "").trim() || "client";
        return new NextResponse(Buffer.from(pdfBytes), {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="timesheet-${safeClient}-${periodFileStem}.pdf"`,
          },
        });
      }

      // Multi-client zip: load SE contact-log extras + signatures per client.
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      for (const group of clientGroups) {
        const extras = await seTimesheetExtrasForGroup(
          admin,
          group,
          shared.monthKey,
          esName
        );
        const pdfBytes = await buildRoutedClientTimesheetPdf({
          ...shared,
          esName: extras.useGvraLayout ? extras.esNameForPdf : shared.esName,
          clientName: group.clientName,
          entries: group.entries,
          serviceName: group.serviceName ?? resolveTimesheetGroupServiceName(group.entries),
          contactByLogId: extras.contactByLogId,
          signatures: extras.signatures,
          vrAuthorization: extras.vrAuthorization,
        });
        const safeClient = group.clientName.replace(/[<>:"/\\|?*]/g, "").trim() || "client";
        zip.file(`timesheet-${safeClient}-${periodFileStem}.pdf`, pdfBytes);
      }
      const zipBytes = await zip.generateAsync({ type: "uint8array" });
      return new NextResponse(Buffer.from(zipBytes), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="timesheets-${periodFileStem}.zip"`,
        },
      });
    } catch (pdfErr) {
      if (isGvraSeTimesheetTemplateMissingError(pdfErr)) {
        return NextResponse.json(
          {
            error:
              "SE Time Sheet template is not installed yet. Place form-a.pdf under gvra-se-forms/ and retry.",
          },
          { status: 503 }
        );
      }
      throw pdfErr;
    }
  } catch (err) {
    return respondWithLoggedError("staff", route, err, actor);
  }
}
