import { type BillingCycle, type CycleFields } from "./billing-cycle";
import { sirahIsFullScholarship } from "./fee-status";
import { cyclePaid, monthNumber, paidCycles, paidCyclesFrom, shiftMonth } from "./finance";
import { CONVERTED_PAYING_PRICING_VERSION } from "./standard-monthly";

/* Which month a monthly student has paid through, for every badge, count and
 * filter: finance's own rule (paidCyclesFrom), which needs no cohort-cycle
 * fields, so older "Monthly plan" records are read like everyone else.
 * Pure and client-safe. Reporting only: access and billing never read this. */

export type PaidThroughOrder = CycleFields & {
  plan: string;
  paidCount: number;
  paymentState: string;
  enrolmentState: string;
  pricingVersion: string;
  amountMinor: number;
  providerSubscriptionId: string | null;
  cancelledAt: Date | null;
  programmeStart: Date | null;
};

/**
 * The last billing month ("2026-11") the student has paid for, and the last
 * one of their programme. Null when the paid count does not decide it:
 * - a full scholarship owes nothing, and a full-plan student owes no month;
 * - a card / PayPal subscription says itself what is paid;
 * - a stopped, completed or refunded order keeps its own handling;
 * - a student moved from a free place to paying had free months in between, so
 *   counting payments from the start would leave them behind for good: their
 *   billing date decides;
 * - nothing has been paid yet.
 * `firstPaidAt` stands in for a missing programmeStart. `ledgerMonths` are the
 * months fully paid on a staff payment plan: those payments do not raise
 * paidCount, so without them a student who has paid would read as owing.
 */
export function sirahPaidThrough(
  order: PaidThroughOrder,
  paid: { firstPaidAt: Date | null; ledgerMonths: string[] },
  cycle: BillingCycle,
): { paidThrough: string; lastOwed: string | null } | null {
  if (order.plan !== "MONTHLY" || order.providerSubscriptionId || sirahIsFullScholarship(order)) return null;
  if (order.cancelledAt || !["ACTIVE", "PENDING"].includes(order.enrolmentState)) return null;
  if (["REFUNDED", "REFUND_PENDING"].includes(order.paymentState)) return null;
  if (order.pricingVersion === CONVERTED_PAYING_PRICING_VERSION) return null;
  const start = order.programmeStart ?? paid.firstPaidAt;
  const counted = start ? paidCyclesFrom(order, start, order.paidCount, cycle) : null;
  const paidThrough = [...paid.ledgerMonths, ...(counted ? [counted.paidThrough] : [])].sort().at(-1);
  return paidThrough ? { paidThrough, lastOwed: counted?.lastOwed ?? null } : null;
}

/**
 * The billing month ("2027-01") a payment plan is paid up to: the one after the
 * latest month fully paid by `month`, and after any paid ahead in a row. Null
 * when no month up to `month` is paid. A later month paid on its own does not
 * count: the one before it is still owed. An older unpaid month stays arrears
 * on the plan, as in sirahPaidThrough.
 */
export function planNextUnpaidMonth(paidMonths: string[], month: string) {
  const latest = paidMonths.filter((paid) => monthNumber(paid) <= monthNumber(month)).sort().at(-1);
  if (!latest) return null;
  let next = shiftMonth(latest, 1);
  while (paidMonths.includes(next)) next = shiftMonth(next, 1);
  return next;
}

/** Whether `month` is after the months paid for, within the programme. */
export function sirahBehind(paid: ReturnType<typeof sirahPaidThrough>, month: string) {
  return paid !== null && monthNumber(month) > monthNumber(paid.paidThrough) &&
    (paid.lastOwed === null || monthNumber(month) <= monthNumber(paid.lastOwed));
}

/**
 * Whether the student has paid for `month`, by the rule behind finance's
 * "Collected for <month>" (paidCycles + cyclePaid on their FIRST and RENEWAL
 * payments, card renewals included). Two kinds finance's rule cannot see are
 * added: a month fully paid on a staff payment plan (`ledgerMonths`), which
 * records no payment event, and a full-plan student, who has paid every month.
 */
export function sirahPaidForMonth(
  order: CycleFields & { plan: string; paidCount: number; paymentState: string; programmeStart: Date | null },
  paid: { payments: Date[]; ledgerMonths: string[] },
  month: string,
  cycle: BillingCycle,
) {
  if (paid.ledgerMonths.includes(month)) return true;
  if (order.plan === "ANNUAL") return order.paymentState === "PAID" && order.paidCount > 0;
  return cyclePaid(paidCycles(order, paid.payments, cycle), month);
}
