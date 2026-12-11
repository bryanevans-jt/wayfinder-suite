/** Staff/admin-only Legacy pill. Never use on Counselor View, PDFs, or official reports. */
export function LegacyTraditionalSeBadge({
  title = "Legacy Traditional Supported Employment — prioritize job placement or a new authorization",
}: {
  title?: string;
}) {
  return (
    <span
      className="ml-2 inline-flex rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-800"
      title={title}
    >
      Legacy
    </span>
  );
}
