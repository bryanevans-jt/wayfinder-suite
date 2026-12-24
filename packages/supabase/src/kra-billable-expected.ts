import { formatBillableHours } from "./client-billable";

/**
 * Expected billable hours for a team member in a calendar month.
 *
 * Mid-month policy: only the specialist who holds the client for the month
 * (live assignee for the current month; end-of-month assignee for past months)
 * receives the per-client expectation. Prior assignees from earlier in the month
 * do not. KRA billable totals for that holder may still include hours logged by
 * others on the client (see successor_inherits_client_month_hours); payroll
 * actuals stay specialist-own hours only.
 */
export function expectedBillableMinutesForClients(
  clients: Array<{ thresholdHours: number }>
): number {
  return clients.reduce((sum, c) => {
    const hours = Number(c.thresholdHours);
    if (!Number.isFinite(hours) || hours <= 0) return sum;
    return sum + hours * 60;
  }, 0);
}

/**
 * Split client-month billable minutes into KRA (may include others) vs payroll
 * (holder's own entries only). Payroll rollups never use this for actuals —
 * they sum by time-entry es_user_id — but tests and KRA rows share the split.
 */
export function kraVsPayrollMinutesForExpectationHolder(opts: {
  clientMonthTotalMinutes: number;
  holderSelfMinutes: number;
  successorInheritsClientMonthHours: boolean;
}): { kraMinutes: number; payrollSelfMinutes: number } {
  const total = Math.max(0, Number(opts.clientMonthTotalMinutes) || 0);
  const self = Math.max(0, Number(opts.holderSelfMinutes) || 0);
  return {
    kraMinutes: opts.successorInheritsClientMonthHours ? total : self,
    payrollSelfMinutes: self,
  };
}

export function formatExpectedBillableHours(minutes: number): string {
  return formatBillableHours(minutes);
}
