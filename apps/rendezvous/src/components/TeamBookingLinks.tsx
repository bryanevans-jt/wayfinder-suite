import { CopyLinkButton } from "@/components/CopyLinkButton";

export type TeamBookingLinkRow = {
  staffUserId: string;
  name: string;
  roleLabel: string;
  bookingUrl: string;
};

type Props = {
  links: TeamBookingLinkRow[];
  scopeLabel: string;
};

/** Read-only list of Open booking pages for supervisors / admin-tier viewers. */
export function TeamBookingLinks({ links, scopeLabel }: Props) {
  return (
    <section className="rv-rise mt-12">
      <p className="rv-kicker">Team</p>
      <h2 className="rv-display mt-2 text-2xl sm:text-3xl">Team Booking Links</h2>
      <p className="mt-2 max-w-2xl text-brand-black/70">
        Open booking pages for {scopeLabel}. Closed schedules are hidden.
      </p>
      {links.length === 0 ? (
        <p className="mt-4 text-sm text-brand-black/60">No open booking pages in scope.</p>
      ) : (
        <ul className="mt-6 divide-y divide-[color:var(--rv-line)] border-y border-[color:var(--rv-line)]">
          {links.map((row) => (
            <li
              key={row.staffUserId}
              className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-semibold text-brand-green">{row.name}</p>
                <p className="text-sm text-brand-black/60">{row.roleLabel}</p>
              </div>
              <CopyLinkButton url={row.bookingUrl} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
