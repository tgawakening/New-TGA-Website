/* The Stripe double-charge guard's date rule.
 *
 * A student with a card subscription sometimes pays a month another way (bank
 * transfer, recorded by staff). The card must then skip that one month: its
 * next charge moves to the following charge date. Nothing here moves money.
 *
 * Pure functions only. The new date is always worked out from the
 * subscription's own next charge and the month paid, never "add one month",
 * so applying the same paid month again changes nothing. Months are Pakistan
 * calendar months ("2027-01"), named after the charge that falls in them,
 * which is the cohort billing month for every subscription on the cohort
 * cycle (lib/sirah/billing-cycle.ts). */

const PKT_OFFSET_MS = 5 * 3600 * 1000;
export const PAID_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isStripeSubscriptionId = (id: string | null | undefined): id is string => !!id?.startsWith("sub_");

/** The Pakistan calendar month an instant falls in. */
export function chargeMonth(at: Date) {
  return new Date(at.getTime() + PKT_OFFSET_MS).toISOString().slice(0, 7);
}

/** Whole months later on the same Pakistan calendar day and time (the last
 * day of a shorter month). */
export function addChargeMonths(at: Date, months: number) {
  const local = new Date(at.getTime() + PKT_OFFSET_MS);
  const day = local.getUTCDate();
  local.setUTCDate(1);
  local.setUTCMonth(local.getUTCMonth() + months);
  const last = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
  local.setUTCDate(Math.min(day, last));
  return new Date(local.getTime() - PKT_OFFSET_MS);
}

/** The month a payment covers, when it takes the student to `paidThrough`. */
export const monthEndingAt = (paidThrough: Date) => chargeMonth(addChargeMonths(paidThrough, -1));

export type SubscriptionCharge = {
  status: string;
  /** When Stripe charges next (the end of the current period or trial). */
  nextCharge: Date | null;
  cancelAt: Date | null;
  cancelAtPeriodEnd: boolean;
};

export type DeferralPlan =
  /** Move the next charge to `to`. */
  | { kind: "DEFER"; from: Date; to: Date }
  /** An earlier month is still to be charged; the paid month's turn comes after. */
  | { kind: "WAIT"; nextCharge: Date }
  /** The next charge is already after the paid month. */
  | { kind: "ALREADY_AFTER"; nextCharge: Date }
  /** The subscription ends before it would charge again. */
  | { kind: "NO_CHARGE" }
  /** Stripe may still collect an unpaid invoice, which moving a date cannot stop. */
  | { kind: "BLOCKED"; reason: string };

export function planDeferral(sub: SubscriptionCharge, paidMonth: string): DeferralPlan {
  if (["canceled", "incomplete_expired"].includes(sub.status)) return { kind: "NO_CHARGE" };
  if (!["active", "trialing"].includes(sub.status))
    return { kind: "BLOCKED", reason: `The card subscription is ${sub.status.replaceAll("_", " ")} in Stripe, so an unpaid invoice may still be collected.` };
  if (!sub.nextCharge) return { kind: "BLOCKED", reason: "Stripe did not report the next charge date." };
  if (sub.cancelAtPeriodEnd || (sub.cancelAt && sub.cancelAt <= sub.nextCharge)) return { kind: "NO_CHARGE" };
  const due = chargeMonth(sub.nextCharge);
  if (due < paidMonth) return { kind: "WAIT", nextCharge: sub.nextCharge };
  if (due > paidMonth) return { kind: "ALREADY_AFTER", nextCharge: sub.nextCharge };
  const next = addChargeMonths(sub.nextCharge, 1);
  // The last month of the programme: no later than the date the subscription ends.
  return { kind: "DEFER", from: sub.nextCharge, to: sub.cancelAt && sub.cancelAt < next ? sub.cancelAt : next };
}
