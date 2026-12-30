import { CONTACT_LOG_NOTES_LABEL } from "@wayfinder/branding/constants";
import {
  buildClientActivityInsertFkIds,
  insertContactLogForClient,
  insertEsTimeEntry,
  todayLocalDate,
} from "@wayfinder/supabase";
import { isNoteOnlyActivityCode } from "@wayfinder/supabase/client-billable";
import { loadActivityTypeById } from "@wayfinder/supabase/es-time-tracking";
import type { ActionResult } from "@wayfinder/supabase/error-log";
import { friendlyApplicationSaveError } from "@wayfinder/supabase/error-log";
import { resolveEpisodeForActivity } from "@wayfinder/supabase/service-episodes";
import {
  contactLogSaveBlockedForRole,
  contactLogServiceDateAllowedForCompleteDismissed,
  evaluateClientContactLogLock,
  evaluateCompleteDismissedContactLogEligibility,
} from "@wayfinder/supabase/client-authorization-lock";
import {
  loadClientAuthorizations,
  mapAuthorizationRowsToPeriods,
} from "@wayfinder/supabase/client-authorizations";
import {
  authorizationCoversToday,
  autoRevokeContactLogExceptionIfAuthCoversToday,
  isContactLogExceptionEffectivelyActive,
  loadActiveContactLogException,
} from "@wayfinder/supabase/contact-log-exceptions";
import {
  parseNullableBoolean,
  validateGvraSeActivityCategories,
} from "@wayfinder/supabase/gvra-se-activity";
import { localDateStringInTz, STAFF_CLOCK_TIMEZONE } from "@wayfinder/supabase/staff-time-clock-shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordContactLogEvent } from "@/lib/contact-log-events";

export type SaveClientContactLogInput = {
  clientId: string;
  actorRole?: string | null;
  /** When authorization ended, field specialists may use a date within a prior period. */
  contactServiceDate?: string | null;
  contactNotes: string;
  internalNotes: string;
  serviceEpisodeId?: string | null;
  clientPresent?: boolean;
  deliveryMode?: "in_person" | "virtual" | "phone" | null;
  /** Traditional SE: null = blank; undefined = omit from insert. */
  inCommunity?: boolean | null;
  gvraActivityCategories?: string[] | null;
  gvraActivityOther?: string | null;
  time?: {
    activityTypeId: string;
    durationMinutes: number;
    serviceDate?: string;
    startTime?: string;
    endTime?: string;
  };
};

async function clientFkIds(
  admin: SupabaseClient,
  clientId: string
): Promise<string[]> {
  const { data: clientRow } = await admin
    .from("clients")
    .select("id, user_id, profile_id")
    .eq("id", clientId)
    .maybeSingle();
  return clientRow ? buildClientActivityInsertFkIds(clientRow) : [clientId];
}

/**
 * Time-entry narrative for GVRA-facing / export paths.
 * Uses counselor-visible notes only — never internal ES notes.
 */
function narrativeForContactTime(outcome: string): string {
  const combined = outcome.trim();
  if (combined.length >= 10) {
    return combined;
  }
  const padded = `Contact: ${combined}`;
  return padded.length >= 10 ? padded : `${padded} (logged in Wayfinder Pro)`;
}

export async function saveClientContactLog(
  admin: SupabaseClient,
  userId: string,
  input: SaveClientContactLogInput
): Promise<ActionResult> {
  const outcome = input.contactNotes.trim();
  if (!outcome) {
    return { ok: false, error: `${CONTACT_LOG_NOTES_LABEL} are required.` };
  }

  const { data: clientMeta } = await admin
    .from("clients")
    .select(
      "id, current_service_id, current_stage_id, authorization_end_date, created_at, archived_at"
    )
    .eq("id", input.clientId)
    .maybeSingle();
  let serviceName: string | null = null;
  const serviceId = (clientMeta?.current_service_id as string | null) ?? null;
  if (serviceId) {
    const { data: svc } = await admin.from("services").select("name").eq("id", serviceId).maybeSingle();
    serviceName = (svc?.name as string | null) ?? null;
  }

  let stageTitle: string | null = null;
  const stageId = (clientMeta?.current_stage_id as string | null) ?? null;
  if (stageId) {
    const { data: stage } = await admin
      .from("service_milestones")
      .select("title")
      .eq("id", stageId)
      .maybeSingle();
    stageTitle = (stage?.title as string | null) ?? null;
  }

  const { data: assignmentRow } = await admin
    .from("es_client_assignments")
    .select("client_id")
    .eq("es_user_id", userId)
    .eq("client_id", input.clientId)
    .maybeSingle();
  const isAssigned = Boolean(assignmentRow);

  const todayYmd = localDateStringInTz(new Date(), STAFF_CLOCK_TIMEZONE);
  const authRows = await loadClientAuthorizations(admin, input.clientId);
  const fallbackPeriod =
    clientMeta?.authorization_end_date && clientMeta.created_at
      ? [
          {
            startDate: localDateStringInTz(
              new Date(clientMeta.created_at as string),
              STAFF_CLOCK_TIMEZONE
            ),
            endDate: (clientMeta.authorization_end_date as string).slice(0, 10),
          },
        ]
      : [];
  const authPeriods =
    authRows.length > 0 ? mapAuthorizationRowsToPeriods(authRows) : fallbackPeriod;
  const serviceDateYmd =
    input.contactServiceDate?.trim() || input.time?.serviceDate?.trim() || todayYmd;

  const archiveEligibility = evaluateCompleteDismissedContactLogEligibility({
    archivedAt: (clientMeta?.archived_at as string | null) ?? null,
    stageTitle,
    isAssigned,
    authorizations: authPeriods,
  });
  if (archiveEligibility.archiveLocksCasework) {
    const archiveDateCheck = contactLogServiceDateAllowedForCompleteDismissed({
      eligibility: archiveEligibility,
      serviceDateYmd,
    });
    if (!archiveDateCheck.allowed) {
      return {
        ok: false,
        error:
          archiveDateCheck.message ??
          "This client is archived. Contact logs cannot be added.",
      };
    }
  } else {
    const lock = evaluateClientContactLogLock({
      authorizations: authPeriods,
      serviceName,
      todayYmd,
    });
    const coversToday = authorizationCoversToday(authPeriods, todayYmd);
    const exceptionRow = await loadActiveContactLogException(admin, {
      clientId: input.clientId,
      staffUserId: userId,
    });
    if (exceptionRow?.id && coversToday) {
      await autoRevokeContactLogExceptionIfAuthCoversToday(admin, {
        exceptionId: exceptionRow.id,
        revokedBy: null,
        authorizationCoversToday: true,
      });
    }
    const exceptionActive =
      Boolean(exceptionRow?.id) &&
      isContactLogExceptionEffectivelyActive({
        revokedAt: exceptionRow?.revoked_at,
        authorizationCoversToday: coversToday,
      });
    const block = contactLogSaveBlockedForRole({
      role: input.actorRole,
      lock,
      serviceDateYmd,
      exceptionActive,
    });
    if (block.blocked) {
      return { ok: false, error: block.message ?? "Authorization ended — contact logs paused." };
    }
  }

  const fkIds = await clientFkIds(admin, input.clientId);

  const episodeResolution = await resolveEpisodeForActivity(admin, {
    clientId: input.clientId,
    episodeId: input.serviceEpisodeId,
  });

  if (episodeResolution.needsPicker) {
    return {
      ok: false,
      error:
        "This client has more than one active authorization. Select which service this activity belongs to.",
    };
  }

  const episodeId = episodeResolution.episodeId;

  const hasGvraPayload =
    input.inCommunity !== undefined ||
    input.gvraActivityCategories !== undefined ||
    input.gvraActivityOther !== undefined;

  let inCommunity: boolean | null | undefined = undefined;
  let gvraActivityCategories: string[] | null | undefined = undefined;
  let gvraActivityOther: string | null | undefined = undefined;

  if (hasGvraPayload) {
    const parsedCommunity =
      input.inCommunity === undefined
        ? undefined
        : parseNullableBoolean(input.inCommunity);
    if (input.inCommunity !== undefined && parsedCommunity === undefined) {
      return { ok: false, error: "In Community must be yes, no, or blank." };
    }
    inCommunity = parsedCommunity;

    const validated = validateGvraSeActivityCategories({
      categories: input.gvraActivityCategories ?? [],
      other: input.gvraActivityOther ?? null,
    });
    if (!validated.ok) {
      return { ok: false, error: validated.error ?? "Invalid GVRA activity categories." };
    }
    gvraActivityCategories = validated.categories;
    gvraActivityOther = validated.other;
  }

  const contactLogId = await insertContactLogForClient(admin, {
    loggedBy: userId,
    fkIds,
    outcome,
    notes: input.internalNotes.trim() || null,
    inCommunity,
    gvraActivityCategories,
    gvraActivityOther,
  });

  if (episodeId) {
    const { error: episodeLinkError } = await admin
      .from("contact_logs")
      .update({ service_episode_id: episodeId })
      .eq("id", contactLogId);
    if (episodeLinkError) {
      console.warn(
        "saveClientContactLog: could not link contact log to service episode:",
        episodeLinkError.message
      );
    }
  }

  await recordContactLogEvent(admin, {
    contactLogId,
    clientId: input.clientId,
    actorUserId: userId,
    eventKind: "created",
    after: {
      public_outcome: outcome,
      notes: input.internalNotes.trim() || null,
    },
  });

  let warning: string | undefined;
  let activityCode: string | null = null;

  if (input.time?.activityTypeId) {
    const activity = await loadActivityTypeById(admin, input.time.activityTypeId);
    activityCode = activity?.code ?? null;
  }

  const skipTime =
    (activityCode && isNoteOnlyActivityCode(activityCode)) ||
    !input.time?.activityTypeId ||
    !input.time.durationMinutes ||
    input.time.durationMinutes <= 0;

  if (!skipTime && input.time?.activityTypeId && input.time.durationMinutes > 0) {
    try {
      const narrative = narrativeForContactTime(outcome);
      await insertEsTimeEntry(admin, {
        esUserId: userId,
        clientId: input.clientId,
        activityTypeId: input.time.activityTypeId,
        serviceDate: input.time.serviceDate ?? todayLocalDate(),
        durationMinutes: input.time.durationMinutes,
        startTime: input.time.startTime,
        endTime: input.time.endTime,
        recordedAt: new Date(),
        narrative,
        linkedSourceType: "contact_log",
        linkedSourceId: contactLogId,
        serviceEpisodeId: episodeId,
        clientPresent: input.clientPresent === true,
        deliveryMode: input.deliveryMode ?? null,
      });
    } catch (timeErr) {
      const timeMessage =
        timeErr instanceof Error ? friendlyApplicationSaveError(timeErr.message) : null;
      warning =
        timeMessage && !timeMessage.includes("We could not save this record")
          ? `Contact saved, but service time was not recorded: ${timeMessage}`
          : "Contact saved, but service time was not recorded. You can add time on the Timesheet page.";
      console.error("saveClientContactLog time entry failed:", timeErr);
    }
  }

  const { markIntakeReadyAfterContactLog } = await import(
    "@wayfinder/supabase/intake-billing"
  );
  await markIntakeReadyAfterContactLog(admin, {
    clientId: input.clientId,
    reason: "contact_log",
    loggedByUserId: userId,
    contactLogId,
    activityCode,
    clientPresent: input.clientPresent,
  });

  return warning ? { ok: true, warning, contactLogId } : { ok: true, contactLogId };
}

