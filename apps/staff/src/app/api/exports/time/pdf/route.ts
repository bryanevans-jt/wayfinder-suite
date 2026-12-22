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
  loadEsTimeEntriesForMonth,
  loadEsTimeEntriesForWeek,
  monthLabelFromKey,
} from "@/lib/es-time-data";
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

async function seTimesheetExtrasForGroup(
  admin: ReturnType<typeof createServiceRoleClient>,
  group: { clientId: string; entries: EsTimeEntryRow[]; serviceName?: string | null },
  monthKey: string,
  /** Currently assigned specialist profile name; blank when none. */
  assignedSpecialistName: string
) {
  const serviceName =
    group.serviceName ?? resolveTimesheetGroupServiceName(group.entries);
  if (!shouldUseGvraSeTimesheetPdfLayout({ serviceName, monthKey })) {
    return {
      useGvraLayout: false as const,
      contactByLogId: undefined,
      signatures: undefined,
      esNameForPdf: assignedSpecialistName,
    };
  }

  const logIds = group.entries
    .filter((e) => e.linked_source_type === "contact_log" && e.linked_source_id)
    .map((e) => e.linked_source_id!) as string[];
  const contactByLogId = await loadGvraSeContactLogExtrasByIds(admin, logIds);

  // Specialist: currently assigned profile name only — blank if none (field stays editable).
  const sig = await loadSeTimesheetSignature(admin, group.clientId, `${monthKey}-01`).catch(
    () => null
  );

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
    esNameForPdf: assignedSpecialistName.trim(),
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
        const group = clientGroups.find((g) => g.clientId === requestedClient);
        if (!group) {
          return NextResponse.json({ error: "No entries for this client" }, { status: 404 });
        }

        const extras = await seTimesheetExtrasForGroup(
          admin,
          group,
          shared.monthKey,
          esNameFromProfile
        );
        const pdfBytes = await buildRoutedClientTimesheetPdf({
          ...shared,
          esName: extras.useGvraLayout ? extras.esNameForPdf : shared.esName,
          clientName: group.clientName,
          entries: group.entries,
          serviceName: group.serviceName ?? resolveTimesheetGroupServiceName(group.entries),
          contactByLogId: extras.contactByLogId,
          signatures: extras.signatures,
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
          esNameFromProfile
        );
        const pdfBytes = await buildRoutedClientTimesheetPdf({
          ...shared,
          esName: extras.useGvraLayout ? extras.esNameForPdf : shared.esName,
          clientName: group.clientName,
          entries: group.entries,
          serviceName: group.serviceName ?? resolveTimesheetGroupServiceName(group.entries),
          contactByLogId: extras.contactByLogId,
          signatures: extras.signatures,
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
          esNameFromProfile
        );
        const pdfBytes = await buildRoutedClientTimesheetPdf({
          ...shared,
          esName: extras.useGvraLayout ? extras.esNameForPdf : shared.esName,
          clientName: group.clientName,
          entries: group.entries,
          serviceName: group.serviceName ?? resolveTimesheetGroupServiceName(group.entries),
          contactByLogId: extras.contactByLogId,
          signatures: extras.signatures,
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
