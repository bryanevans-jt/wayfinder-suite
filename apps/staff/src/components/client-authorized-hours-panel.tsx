"use client";

import { displayServiceCatalogName } from "@wayfinder/branding";

type Props = {
  serviceName: string | null;
  authorizedHours: number | null;
  authorizationStartDate?: string | null;
  authorizationEndDate: string | null;
  authorizationNumber: string | null;
};

/** Read-only snapshot of the current authorization (synced from the latest history row). */
export function ClientAuthorizedHoursPanel({
  serviceName,
  authorizedHours,
  authorizationStartDate,
  authorizationEndDate,
  authorizationNumber,
}: Props) {
  const serviceLabel = displayServiceCatalogName(serviceName) || "this service";

  return (
    <div className="space-y-2 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <div>
        <h3 className="text-sm font-semibold text-brand-black">Current authorization</h3>
        <p className="mt-1 text-xs text-brand-black/60">
          Synced from the latest authorization period for {serviceLabel}. Use Authorization
          history below to add a new period (operations or accounts specialist).
        </p>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-brand-black/55">Auth #</dt>
          <dd className="font-medium text-brand-black">{authorizationNumber?.trim() || "—"}</dd>
        </div>
        <div>
          <dt className="text-brand-black/55">Authorized hours</dt>
          <dd className="font-medium text-brand-black">
            {authorizedHours == null ? "—" : authorizedHours}
          </dd>
        </div>
        <div>
          <dt className="text-brand-black/55">Authorization start date</dt>
          <dd className="font-medium text-brand-black">
            {authorizationStartDate ? authorizationStartDate.slice(0, 10) : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-brand-black/55">End date</dt>
          <dd className="font-medium text-brand-black">
            {authorizationEndDate ? authorizationEndDate.slice(0, 10) : "—"}
          </dd>
        </div>
      </dl>
    </div>
  );
}