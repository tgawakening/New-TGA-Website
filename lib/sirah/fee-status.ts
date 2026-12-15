/* Month-aware fee status shared by the admin payment pill
 * (components/sirah/admin-students.tsx) and the management register sheet
 * sync (services/sirah-register-sync.service.ts), so both always agree.
 * Pure and client-safe: display only, never changes any state. */

import { SCHOLARSHIP_ORDER_VERSION } from "./scholarship-application";

const dueMonth = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "Asia/Karachi" });

/** A full scholarship (no fee) owes nothing. */
export function sirahIsFullScholarship(order: { pricingVersion: string; amountMinor: number }) {
  return order.pricingVersion === SCHOLARSHIP_ORDER_VERSION && order.amountMinor === 0;
}

/**
 * Recurring students are read from the next billing date (server time), not
 * the raw payment flag. Due and unpaid is "<Month> pending" for the month
 * owed (Asia/Karachi); not yet due is paid, but only once a month has been
 * paid: never paid still owes the first month, so it is "<Month> pending"
 * too. Null when the order has no next billing date.
 */
export function sirahDueMonthStatus(
  order: { nextBillingAt: Date | string | null; paidCount: number },
  now: Date | string,
): { paid: true } | { paid: false; label: string } | null {
  if (!order.nextBillingAt) return null;
  const due = new Date(order.nextBillingAt);
  if (due.getTime() <= new Date(now).getTime() || !(order.paidCount > 0))
    return { paid: false, label: `${dueMonth.format(due)} pending` };
  return { paid: true };
}
