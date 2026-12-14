type UncountedEntry = {
  serviceDate: string;
  durationMinutes: number;
};

type Props = {
  entries: UncountedEntry[];
};

/** Minimal profile note for billable time outside any authorization period. */
export function ClientUncountedTimeEntriesNote({ entries }: Props) {
  if (entries.length === 0) return null;
  const totalMinutes = entries.reduce((sum, e) => sum + (e.durationMinutes || 0), 0);
  const hours = Math.round((totalMinutes / 60) * 10) / 10;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <p className="font-medium">Not covered by an authorization</p>
      <p className="mt-1 text-xs text-amber-900/90">
        {entries.length} time {entries.length === 1 ? "entry" : "entries"} (
        {hours} hr) fall outside every authorization period and are not counted toward usage.
        Review service dates or add the matching authorization.
      </p>
      <ul className="mt-2 list-inside list-disc text-xs text-amber-900/90">
        {entries.slice(0, 8).map((e) => (
          <li key={`${e.serviceDate}-${e.durationMinutes}`}>
            {e.serviceDate}: {e.durationMinutes} min
          </li>
        ))}
        {entries.length > 8 ? <li>…and {entries.length - 8} more</li> : null}
      </ul>
    </div>
  );
}
