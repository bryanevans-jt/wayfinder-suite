import { formatAuthorizationHoursUsageLine } from "@wayfinder/supabase/authorization-billed-hours";

type Props = {
  authorizationNumber: string | null;
  startDate: string;
  endDate: string | null;
  billedHours: number;
  authorizedHours: number;
  /** Same count window; omit when totalMinutes is 0. */
  presentRatio?: number | null;
  presentTotalMinutes?: number;
};

/** Profile authorization hours usage + optional neutral in-person note. */
export function ClientAuthorizationHoursBanner({
  authorizationNumber,
  startDate,
  endDate,
  billedHours,
  authorizedHours,
  presentRatio = null,
  presentTotalMinutes = 0,
}: Props) {
  if (!(authorizedHours >= 0) || !Number.isFinite(authorizedHours)) {
    return null;
  }

  const usageLine = formatAuthorizationHoursUsageLine({
    authorizationNumber,
    startDate,
    endDate,
    billedHours,
    authorizedHours,
  });

  const showPresent =
    presentTotalMinutes > 0 && presentRatio != null && Number.isFinite(presentRatio);
  const presentPct = showPresent ? Math.round(presentRatio * 100) : null;

  return (
    <div
      className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-brand-black/80"
      role="status"
    >
      <p className="font-medium text-brand-black">{usageLine}</p>
      {showPresent ? (
        <p className="mt-1 text-xs text-brand-black/60">
          In-person with client present: {presentPct}% of these hours
        </p>
      ) : null}
    </div>
  );
}
