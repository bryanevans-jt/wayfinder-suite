import { CONTACT_LOG_INTERNAL_NOTES_LABEL } from "./constants";
import { formatPortalDateTime, PORTAL_DISPLAY_TIME_ZONE } from "./portal-datetime";
import type { ReactNode } from "react";

export type ClientActivityFeedItem =
  | {
      kind: "contact";
      id: string;
      at: string;
      public_outcome: string | null;
      notes: string | null;
      logged_by?: string | null;
      /** Staff-only: half-hour-rounded billed hours when showBilledHours is on. */
      billed_hours?: number | null;
    }
  | { kind: "milestone"; id: string; at: string; title: string }
  | {
      kind: "application";
      id: string;
      at: string;
      status: string | null;
      status_other_reason?: string | null;
      company_name: string | null;
      notes: string | null;
    }
  | {
      kind: "meeting";
      id: string;
      at: string;
      status: string;
      starts_at: string;
      location: string;
      timezone: string;
      service_name: string | null;
      es_name: string | null;
    };

type Props = {
  feed: ClientActivityFeedItem[];
  emptyMessage?: string;
  /** When false, internal ES notes are hidden (counselor and client views). */
  showInternalNotes?: boolean;
  /**
   * Staff client profile only: show "1.5 hrs billed" on contact cards that
   * carry billed_hours. Counselor/client/demos leave this off.
   */
  showBilledHours?: boolean;
  /** Optional footer under contact log cards (e.g. ES correction controls). */
  renderContactFooter?: (
    item: Extract<ClientActivityFeedItem, { kind: "contact" }>
  ) => ReactNode;
};

/** Matches authorization half-hour display + singular "1 hr billed". */
export function formatClientActivityBilledHoursLabel(hours: number): string {
  const rounded = Math.round(Number(hours) * 2) / 2;
  if (!Number.isFinite(rounded) || rounded <= 0) return "";
  const amount = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return amount === "1" ? "1 hr billed" : `${amount} hrs billed`;
}

export function ClientActivityTimeline({
  feed,
  emptyMessage = "No activity yet for this client.",
  showInternalNotes = false,
  showBilledHours = false,
  renderContactFooter,
}: Props) {
  if (feed.length === 0) {
    return <p className="mt-6 text-sm text-brand-black/60">{emptyMessage}</p>;
  }

  return (
    <ol
      className="relative mt-6 list-none space-y-0 border-l border-neutral-200 pl-6"
      aria-label="Activity timeline"
    >
      {feed.map((item) => (
        <li key={`${item.kind}-${item.id}`} className="relative mb-10 last:mb-0">
          <span
            className="absolute -left-[29px] mt-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-brand-green"
            aria-hidden="true"
          />
          <time
            className="text-xs font-semibold uppercase tracking-wide text-brand-black/55"
            dateTime={item.at}
          >
            {formatPortalDateTime(item.at)}
          </time>
          {item.kind === "milestone" ? (
            <div className="mt-2 rounded-xl border border-neutral-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-green">
                Milestone
              </p>
              <p className="mt-1 text-base font-medium text-brand-black">{item.title}</p>
            </div>
          ) : item.kind === "application" ? (
            <div className="mt-2 rounded-xl border border-neutral-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-gold">
                Application
              </p>
              <p className="mt-2 text-base font-semibold text-brand-black">
                {item.company_name?.trim() || "Employer not specified"}
              </p>
              <p className="mt-1 text-sm text-brand-black/80">
                Status: {item.status?.trim() || "—"}
              </p>
              {item.status?.trim().toLowerCase() === "other" && item.status_other_reason?.trim() ? (
                <p className="mt-1 text-sm text-brand-black/75">
                  Reason: {item.status_other_reason}
                </p>
              ) : null}
              {item.notes?.trim() ? (
                <p className="mt-3 border-t border-neutral-100 pt-3 text-sm text-brand-black/75">
                  {item.notes}
                </p>
              ) : null}
            </div>
          ) : item.kind === "meeting" ? (
            <div className="mt-2 rounded-xl border border-neutral-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-green">
                {item.service_name?.trim() === "Intake" ? "Intake scheduled" : "Meeting"}
              </p>
              <p className="mt-2 text-base font-semibold text-brand-black">
                {item.service_name?.trim() === "Intake"
                  ? "Intake scheduled"
                  : `${item.service_name?.trim() || "Wayfinder service"} meeting`}
                {item.es_name && item.service_name?.trim() !== "Intake"
                  ? ` with ${item.es_name}`
                  : item.service_name?.trim() === "Intake" && item.es_name
                    ? ` · ${item.es_name}`
                    : ""}
              </p>
              <p className="mt-1 text-sm text-brand-black/80">
                {formatPortalDateTime(
                  item.starts_at,
                  item.timezone?.trim() || PORTAL_DISPLAY_TIME_ZONE
                )}{" "}
                · {item.location}
              </p>
              <p className="mt-1 text-xs uppercase tracking-wide text-brand-black/55">
                {item.service_name?.trim() === "Intake"
                  ? "Scheduled"
                  : item.status === "accepted"
                    ? "Confirmed"
                    : item.status}
              </p>
            </div>
          ) : (
            <div className="mt-2 rounded-xl border border-neutral-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-green">
                Contact log
              </p>
              <p className="mt-2 text-base leading-snug text-brand-black">
                {item.public_outcome?.trim() ? item.public_outcome : "—"}
              </p>
              {showBilledHours &&
              item.billed_hours != null &&
              item.billed_hours > 0 ? (
                <p className="mt-1 text-sm text-brand-black/60">
                  {formatClientActivityBilledHoursLabel(item.billed_hours)}
                </p>
              ) : null}
              {showInternalNotes && item.notes?.trim() ? (
                <p className="mt-3 border-t border-neutral-100 pt-3 text-sm text-brand-black/75">
                  <span className="font-medium text-brand-black/55">
                    {CONTACT_LOG_INTERNAL_NOTES_LABEL}:{" "}
                  </span>
                  {item.notes}
                </p>
              ) : null}
              {renderContactFooter ? renderContactFooter(item) : null}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
