"use client";

import {
  CONTACT_LOG_INTERNAL_NOTES_LABEL,
  CONTACT_LOG_NOTES_LABEL,
} from "@wayfinder/branding/constants";
import {
  activityCountsTowardClientBillable,
  isNoteOnlyActivityCode,
} from "@wayfinder/supabase/client-billable";
import {
  defaultServiceDateWithinDatedPeriods,
  serviceDateAllowedByAuthorizationPeriods,
  type ContactLogLockClientProps,
} from "@wayfinder/supabase/client-authorization-lock";
import {
  DEFAULT_ACTIVITY_CODES,
  defaultActivityMinutes,
  todayLocalDate,
  type ServiceActivityType,
} from "@wayfinder/supabase/es-time-tracking";
import type { ActionResult } from "@wayfinder/supabase/error-log";
import type { ServiceEpisodeRow } from "@wayfinder/supabase/service-episodes";
import { suggestContactLogFollowUps } from "@wayfinder/supabase/contact-log-suggestions";
import {
  GVRA_SE_ACTIVITY_CATEGORIES,
  GVRA_SE_ACTIVITY_CATEGORY_LABELS,
  type GvraSeActivityCategory,
  validateGvraSeActivityCategories,
} from "@wayfinder/supabase/gvra-se-activity";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { ServiceEpisodePicker } from "@/components/service-episode-picker";
import { TimeActivityFields, useTimeActivityDefaults } from "@/components/time-activity-fields";
import { ContactLogDailyCopy } from "@/components/contact-log-daily-copy";

type Props = {
  clientId: string;
  activities: ServiceActivityType[];
  clientName: string;
  currentStageTitle?: string | null;
  esName?: string | null;
  canSubmitVpr?: boolean;
  activeEpisodes?: ServiceEpisodeRow[];
  readOnly?: boolean;
  /** Serializable lock/catch-up state from the server (no functions). */
  contactLogLock?: ContactLogLockClientProps | null;
  /** Traditional Supported Employment clients show GVRA In Community + activity categories. */
  isTraditionalSe?: boolean;
};

export function ClientContactLogForm({
  clientId,
  activities,
  clientName,
  currentStageTitle = "",
  esName = "",
  canSubmitVpr = true,
  activeEpisodes = [],
  readOnly = false,
  contactLogLock = null,
  isTraditionalSe = false,
}: Props) {
  const router = useRouter();
  const defaults = useTimeActivityDefaults(activities, DEFAULT_ACTIVITY_CODES.contact);
  const [contactNotes, setContactNotes] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [activityTypeId, setActivityTypeId] = useState(defaults.activityTypeId);
  const [durationMinutes, setDurationMinutes] = useState(defaults.durationMinutes);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [clientPresent, setClientPresent] = useState(true);
  const [deliveryMode, setDeliveryMode] = useState<"in_person" | "virtual" | "phone">("in_person");
  const [inCommunity, setInCommunity] = useState<"" | "yes" | "no">("");
  const [gvraCategories, setGvraCategories] = useState<GvraSeActivityCategory[]>([]);
  const [gvraActivityOther, setGvraActivityOther] = useState("");
  const [serviceEpisodeId, setServiceEpisodeId] = useState(activeEpisodes[0]?.id ?? "");
  const [serviceDate, setServiceDate] = useState(() => {
    if (contactLogLock?.archiveCatchUp && contactLogLock.periods.length > 0) {
      return defaultServiceDateWithinDatedPeriods(contactLogLock.periods, todayLocalDate());
    }
    return todayLocalDate();
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!serviceEpisodeId && activeEpisodes[0]?.id) {
      setServiceEpisodeId(activeEpisodes[0].id);
    }
  }, [activeEpisodes, serviceEpisodeId]);

  useEffect(() => {
    if (!contactLogLock?.archiveCatchUp || contactLogLock.periods.length === 0) {
      return;
    }
    setServiceDate((current) =>
      serviceDateAllowedByAuthorizationPeriods(contactLogLock.periods, current)
        ? current
        : defaultServiceDateWithinDatedPeriods(contactLogLock.periods, todayLocalDate())
    );
  }, [contactLogLock?.archiveCatchUp, contactLogLock?.periods]);

  useEffect(() => {
    const match =
      activities.find((a) => a.id === activityTypeId) ??
      activities.find((a) => a.code === DEFAULT_ACTIVITY_CODES.contact) ??
      activities[0];
    if (!match) {
      return;
    }
    if (activityTypeId !== match.id) {
      setActivityTypeId(match.id);
      setDurationMinutes(defaultActivityMinutes(match));
    }
  }, [activities, activityTypeId]);

  const selectedActivity = activities.find((a) => a.id === activityTypeId);
  const noteOnlyActivity = isNoteOnlyActivityCode(selectedActivity?.code);
  const suggestions = useMemo(
    () =>
      suggestContactLogFollowUps({
        activityName: selectedActivity?.name ?? "",
        narrative: contactNotes,
        daysSinceLastContact: null,
        hasOpenApplications: false,
      }),
    [selectedActivity?.name, contactNotes]
  );

  const contactLogLockedMessage = contactLogLock?.locked
    ? contactLogLock.message
    : null;
  const archiveCatchUp = Boolean(contactLogLock?.archiveCatchUp);
  const catchUpOnly = Boolean(contactLogLock?.locked && contactLogLock.periods.length > 0);
  const exceptionActive = Boolean(contactLogLock?.exceptionActive);
  const requireDatedServiceDate = catchUpOnly || archiveCatchUp;

  function toggleGvraCategory(slug: GvraSeActivityCategory) {
    setGvraCategories((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  }

  function save() {
    setError(null);
    setNotice(null);
    if (contactLogLockedMessage && !catchUpOnly) {
      setError(contactLogLockedMessage);
      return;
    }
    if (
      requireDatedServiceDate &&
      !serviceDateAllowedByAuthorizationPeriods(contactLogLock?.periods, serviceDate)
    ) {
      setError(
        archiveCatchUp
          ? "Pick a service date within an authorization period that has both a start and end date."
          : "Pick a service date within an authorization period, or ask operations to add a new authorization."
      );
      return;
    }
    if (
      !noteOnlyActivity &&
      activityTypeId &&
      durationMinutes > 0 &&
      !startTime &&
      !endTime
    ) {
      setError("Enter a start time, an end time, or both when logging service time.");
      return;
    }
    if (activeEpisodes.length > 1 && !serviceEpisodeId) {
      setError("Select which authorization this activity belongs to.");
      return;
    }
    if (isTraditionalSe) {
      const gvraCheck = validateGvraSeActivityCategories({
        categories: gvraCategories,
        other: gvraActivityOther,
      });
      if (!gvraCheck.ok) {
        setError(gvraCheck.error ?? "Check GVRA activity categories.");
        return;
      }
    }
    startTransition(async () => {
      try {
        const res = await fetch("/api/es/contact-log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId,
            contactNotes,
            internalNotes,
            serviceEpisodeId: serviceEpisodeId || undefined,
            contactServiceDate: requireDatedServiceDate ? serviceDate : undefined,
            clientPresent,
            deliveryMode,
            ...(isTraditionalSe
              ? {
                  inCommunity:
                    inCommunity === "yes" ? true : inCommunity === "no" ? false : null,
                  gvraActivityCategories: gvraCategories,
                  gvraActivityOther: gvraCategories.includes("other")
                    ? gvraActivityOther.trim() || null
                    : null,
                }
              : {}),
            time:
              !noteOnlyActivity && activityTypeId && durationMinutes > 0
                ? {
                    activityTypeId,
                    durationMinutes,
                    serviceDate,
                    ...(startTime ? { startTime } : {}),
                    ...(endTime ? { endTime } : {}),
                  }
                : undefined,
          }),
        });

        const result = (await res.json()) as ActionResult;
        if (!res.ok || !result.ok) {
          setError(
            !result.ok && result.error
              ? result.error
              : "We could not save this contact log. Please try again."
          );
          return;
        }

        if (result.warning) {
          setNotice(result.warning);
        }
        setContactNotes("");
        setInternalNotes("");
        setStartTime("");
        setEndTime("");
        setInCommunity("");
        setGvraCategories([]);
        setGvraActivityOther("");
        try {
          router.refresh();
        } catch {
          // Save succeeded even if refresh fails.
        }
      } catch {
        setError("We could not save this contact log. Please try again.");
      }
    });
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-brand-black/60">
        Log contact
      </h2>
      {readOnly ? (
        <p className="mt-1 text-xs text-amber-900/80">Preview only — saving is disabled.</p>
      ) : null}
      {contactLogLockedMessage ? (
        <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          {contactLogLockedMessage}
          {archiveCatchUp
            ? " Choose a service date from the authorization start through end date below."
            : catchUpOnly
              ? " You can still log contact for a service date inside a past authorization period below."
              : null}
        </p>
      ) : null}
      {exceptionActive && !contactLogLockedMessage ? (
        <p className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-950">
          Logging is allowed under an approved exception while authorization has ended. When a new
          authorization is entered, time on dates within its range counts toward it automatically.
        </p>
      ) : null}
      <p className="mt-1 text-xs text-brand-black/60">
        Choose an activity type and describe what happened in {CONTACT_LOG_NOTES_LABEL.toLowerCase()}.
        Counselors see those notes on the timeline. Service time is optional — clear the activity
        field to skip time entry. When you log time, duration plus a start and/or end time are
        required.
      </p>
      <div className="mt-3 space-y-3">
        <label className="block text-sm font-medium text-brand-black">
          {CONTACT_LOG_NOTES_LABEL}
          <textarea
            value={contactNotes}
            onChange={(e) => setContactNotes(e.target.value)}
            rows={3}
            placeholder="What happened? Include follow-up plans, who you spoke with, and next steps."
            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-brand-black outline-none ring-brand-green focus:ring-2"
            disabled={pending || readOnly}
          />
        </label>
        <label className="block text-sm font-medium text-brand-black">
          {CONTACT_LOG_INTERNAL_NOTES_LABEL}
          <textarea
            value={internalNotes}
            onChange={(e) => setInternalNotes(e.target.value)}
            rows={2}
            placeholder="Team-member-only context (not shown to counselors or clients)"
            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-brand-black outline-none ring-brand-green focus:ring-2"
            disabled={pending || readOnly}
          />
        </label>
        <ServiceEpisodePicker
          episodes={activeEpisodes}
          value={serviceEpisodeId}
          onChange={setServiceEpisodeId}
          required={activeEpisodes.length > 1}
          disabled={readOnly}
        />
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm text-brand-black">
            <input
              type="checkbox"
              checked={clientPresent}
              onChange={(e) => setClientPresent(e.target.checked)}
              disabled={pending || readOnly}
              className="h-4 w-4 rounded border-neutral-300 text-brand-green focus:ring-brand-green"
            />
            Client was present
            <span className="ml-1 block text-xs font-normal text-brand-black/55">
              Used for Active (in-person) guidance and intake billing — not for your billable hours
              total (only Case File Review and note-only contact are excluded).
            </span>
          </label>
          <label className="text-sm text-brand-black">
            <span className="mr-2 font-medium">Delivery</span>
            <select
              value={deliveryMode}
              onChange={(e) =>
                setDeliveryMode(e.target.value as "in_person" | "virtual" | "phone")
              }
              disabled={pending || readOnly}
              className="rounded-lg border border-neutral-300 px-2 py-1 text-sm"
            >
              <option value="in_person">In person</option>
              <option value="virtual">Virtual</option>
              <option value="phone">Phone</option>
            </select>
          </label>
        </div>
        {isTraditionalSe ? (
          <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50/80 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-black/60">
              GVRA Supported Employment
            </p>
            <label className="block text-sm font-medium text-brand-black">
              In Community
              <select
                value={inCommunity}
                onChange={(e) => setInCommunity(e.target.value as "" | "yes" | "no")}
                disabled={pending || readOnly}
                className="mt-1 w-full max-w-xs rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">—</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
            <fieldset disabled={pending || readOnly}>
              <legend className="text-sm font-medium text-brand-black">
                GVRA activity categories
              </legend>
              <p className="mt-1 text-xs text-brand-black/60">
                Select all that apply for this contact. Team members use these categories for GVRA
                reporting.
              </p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {GVRA_SE_ACTIVITY_CATEGORIES.map((slug) => (
                  <label
                    key={slug}
                    className="flex items-center gap-2 text-sm text-brand-black"
                  >
                    <input
                      type="checkbox"
                      checked={gvraCategories.includes(slug)}
                      onChange={() => toggleGvraCategory(slug)}
                      className="h-4 w-4 rounded border-neutral-300 text-brand-green focus:ring-brand-green"
                    />
                    {GVRA_SE_ACTIVITY_CATEGORY_LABELS[slug]}
                  </label>
                ))}
              </div>
            </fieldset>
            {gvraCategories.includes("other") ? (
              <label className="block text-sm font-medium text-brand-black">
                Other activity description
                <textarea
                  value={gvraActivityOther}
                  onChange={(e) => setGvraActivityOther(e.target.value)}
                  rows={2}
                  placeholder="Describe the Other activity"
                  className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-brand-black outline-none ring-brand-green focus:ring-2"
                  disabled={pending || readOnly}
                />
              </label>
            ) : null}
          </div>
        ) : null}
        {catchUpOnly || !contactLogLockedMessage ? (
          <label className="block text-sm font-medium text-brand-black">
            Service date
            <input
              type="date"
              value={serviceDate}
              onChange={(e) => setServiceDate(e.target.value)}
              min={contactLogLock?.dateMin ?? undefined}
              max={contactLogLock?.dateMax ?? undefined}
              disabled={pending || readOnly}
              className="mt-1 w-full max-w-xs rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
            {archiveCatchUp && contactLogLock?.dateMin && contactLogLock?.dateMax ? (
              <span className="mt-1 block text-xs font-normal text-brand-black/60">
                Allowed dates: {contactLogLock.dateMin} through {contactLogLock.dateMax} (must fall
                inside an authorization with a start and end date).
              </span>
            ) : null}
          </label>
        ) : null}
        <TimeActivityFields
          activities={activities}
          defaultCode={DEFAULT_ACTIVITY_CODES.contact}
          activityTypeId={activityTypeId}
          onActivityTypeIdChange={setActivityTypeId}
          durationMinutes={durationMinutes}
          onDurationMinutesChange={setDurationMinutes}
          startTime={startTime}
          endTime={endTime}
          onStartTimeChange={setStartTime}
          onEndTimeChange={setEndTime}
          serviceDate={serviceDate}
          activityTypeLabel="Activity type"
          disabled={pending || readOnly || Boolean(contactLogLockedMessage && !catchUpOnly)}
          hideTimeFields={noteOnlyActivity}
          selectedCountsTowardClientBillable={
            selectedActivity ? activityCountsTowardClientBillable(selectedActivity) : true
          }
        />
        {suggestions.length > 0 ? (
          <div className="flex flex-wrap gap-2" aria-label="Suggestions">
            {suggestions.map((s) => (
              <span
                key={s.id}
                className="rounded-full border border-brand-green/30 bg-brand-green/5 px-3 py-1 text-xs text-brand-black/80"
                title={s.message}
              >
                {s.message}
              </span>
            ))}
          </div>
        ) : null}
        {!readOnly && (!contactLogLockedMessage || catchUpOnly) ? (
          <button
            type="button"
            onClick={save}
            disabled={pending}
            className="rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white hover:bg-brand-green/90 disabled:opacity-60"
          >
            {pending ? "Saving…" : "Save contact log"}
          </button>
        ) : null}
      </div>
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p className="mt-2 text-sm text-amber-800">{notice}</p> : null}
      <div className="mt-4">
        <ContactLogDailyCopy
          clientId={clientId}
          clientName={clientName}
          currentStageTitle={currentStageTitle}
          esName={esName}
          canSubmit={canSubmitVpr}
        />
      </div>
    </div>
  );
}
