import Link from "next/link";

type Props = {
  backHref?: string;
  backLabel?: string;
};

export function ClientAccessDenied({
  backHref = "/dashboard/billable-hours#monthly-timesheet",
  backLabel = "Back to billable hours",
}: Props) {
  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <h1 className="text-2xl font-semibold text-brand-black">
        You don&apos;t have access to this client
      </h1>
      <p className="mt-3 text-sm text-brand-black/70">
        This profile is limited to the current assignee and staff with permission to view it. If you
        logged time for this client on a monthly timesheet, open their name from that timesheet so
        we can confirm the service month.
      </p>
      <p className="mt-6">
        <Link href={backHref} className="text-sm font-semibold text-brand-green hover:underline">
          ← {backLabel}
        </Link>
      </p>
    </main>
  );
}
