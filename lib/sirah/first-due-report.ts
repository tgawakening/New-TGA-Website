/* Which students' stored first due date (SirahOrder.cycleFirstDueAt) is later
 * than the one billing's own rule gives for their programme start
 * (firstRenewalAfterPayment, lib/sirah/billing-cycle.ts).
 *
 * Pure: the runner (scripts/sirah-first-due-report.ts) reads the orders and
 * prints the result. Nothing here, or there, writes anything. */

import { addCycles, CYCLE_PAYMENTS, firstRenewalAfterPayment, orderCycle, type BillingCycle, type CycleFields } from "./billing-cycle";
import { isManualMonthlyMethod } from "./standard-monthly";

export type FirstDueFlag =
  /** Stored exactly one cycle after the correct date. */
  | "MONTH LATE"
  /** Stored two or more cycles after it. */
  | "2+ MONTHS LATE"
  | "CORRECT"
  /** Earlier than the rule gives, or not on the billing day. */
  | "OTHER MISMATCH"
  /** Monthly, but no first due date is stored (anniversary schedule, or never paid). */
  | "NO FIRST DUE"
  /** A first due date is stored but there is no programme start to check it by. */
  | "NO START DATE"
  | "NOT MONTHLY";

export type FirstDueOrder = CycleFields & { plan: string; programmeStart: Date | null };

export function firstDueCheck(order: FirstDueOrder, cohort: BillingCycle): { flag: FirstDueFlag; correct: Date | null } {
  if (order.plan !== "MONTHLY") return { flag: "NOT MONTHLY", correct: null };
  const cycle = orderCycle(order) ?? cohort;
  const correct = order.programmeStart ? firstRenewalAfterPayment(order.programmeStart, cycle) : null;
  const stored = order.cycleFirstDueAt;
  if (!stored) return { flag: "NO FIRST DUE", correct };
  if (!correct) return { flag: "NO START DATE", correct };
  const at = (n: number) => addCycles(correct, n, cycle).getTime() === stored.getTime();
  if (at(0)) return { flag: "CORRECT", correct };
  if (at(1)) return { flag: "MONTH LATE", correct };
  return { flag: stored > addCycles(correct, 1, cycle) ? "2+ MONTHS LATE" : "OTHER MISMATCH", correct };
}

export const isLate = (flag: FirstDueFlag) => flag === "MONTH LATE" || flag === "2+ MONTHS LATE";

export type MethodGroup = "Manual" | "Card (Stripe)" | "PayPal" | "No / other method";

export function methodGroup(method: string | null): MethodGroup {
  if (isManualMonthlyMethod(method)) return "Manual";
  if (method === "STRIPE") return "Card (Stripe)";
  return method === "PAYPAL" ? "PayPal" : "No / other method";
}

/** `d` plus `n` months, on the same UTC day and time (Stripe's own renewal
 * rule), or the month's last day when it is shorter. */
function addUtcMonths(d: Date, n: number) {
  const r = new Date(d);
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  r.setUTCDate(Math.min(d.getUTCDate(), new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate()));
  return r;
}

export type SubscriptionFacts = {
  status: string;
  /** End of the current period: the next charge. */
  nextCharge: Date | null;
  /** The date the subscription stops, if one is set. */
  stopsAt: Date | null;
  stopsAtPeriodEnd: boolean;
  /** The latest invoice is still unpaid, so it may yet be collected. */
  unpaidInvoice: boolean;
};

export type ChargeOutlook =
  | { kind: "OVER"; total: number; thirteenth: Date | null }
  | { kind: "OK"; total: number }
  | { kind: "NO STOP DATE" }
  | { kind: "ENDED" }
  | { kind: "UNKNOWN" };

/** Payments the student will have made if Stripe takes every charge before
 * the subscription stops. A renewal falling exactly on the stop date is not
 * charged. `thirteenth` is the date of the first charge past the twelfth
 * payment (null when that is an unpaid invoice already issued). */
export function chargeOutlook(sub: SubscriptionFacts, paidCount: number): ChargeOutlook {
  if (["canceled", "incomplete_expired"].includes(sub.status)) return { kind: "ENDED" };
  let total = paidCount + (sub.unpaidInvoice ? 1 : 0);
  if (!sub.nextCharge) return { kind: "UNKNOWN" };
  if (!sub.stopsAtPeriodEnd && !sub.stopsAt) return { kind: "NO STOP DATE" };
  let thirteenth: Date | null = null;
  if (!sub.stopsAtPeriodEnd)
    for (let n = 0, at = sub.nextCharge; at < sub.stopsAt!; at = addUtcMonths(sub.nextCharge, ++n)) {
      if (total++ === CYCLE_PAYMENTS) thirteenth = at;
    }
  return total > CYCLE_PAYMENTS ? { kind: "OVER", total, thirteenth } : { kind: "OK", total };
}
