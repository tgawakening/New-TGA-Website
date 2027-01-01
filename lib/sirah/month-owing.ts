import { INCLUDED_ORDERS } from "./admin-records";
import { SIRAH_SLUG } from "./catalog";
import { sirahDueMonthStatus, sirahIsFullScholarship } from "./fee-status";
import { sirahCardFailedOwes, sirahCardFailedOwesWhere, sirahHasEnded, sirahHasLeft, type SirahLeftOrder } from "./left-students";
import { partnerOrderWhere } from "./partners";
import { FULL_SCHOLARSHIP_ORDERS } from "./scholarship-application";

/* Who owes the current billing month: the Students
 * list filter and the pill, from one rule. Pure and client-safe. */

/**
 * A payment that has not gone through: a failed (Stripe dunning) or
 * processing charge, or a receipt awaiting review. The student has not paid
 * the month, whatever their next billing date says: a failed Stripe renewal
 * moves nextBillingAt forward while it retries. Grace is access, not
 * payment, and does not change this.
 */
export const SIRAH_UNSETTLED_PAYMENT_STATES = ["AWAITING_REVIEW", "PROCESSING", "FAILED"] as const;

/** Enrolled, or paused for non-payment after paying before. */
const ENROLLED = [
  { enrolmentState: { in: ["ACTIVE", "COMPLETED"] } },
  { enrolmentState: "PENDING", paidCount: { gt: 0 } },
];

/**
 * Every paying student who owes the billing month, whether or not their
 * course access has lapsed: the Overview "To chase" card, before pay-later grants are taken off. The same
 * month-aware rule as the "<Month> pending" pill in the Students list
 * (lib/sirah/fee-status.ts): a next billing date on or before the month's
 * billing day. Full scholarships, cancelled, excluded and archived orders
 * are left out. Enrolment is ACTIVE or COMPLETED, or PENDING with a payment
 * on record: the renewal sweep moves an unpaid student's enrolment back to
 * PENDING once the grace day passes (access paused), and they still owe.
 * A registration that never paid and never had access is not a student.
 * Also owing: any such student whose payment is failed, processing or under
 * review, whatever their next billing date (they show in "Needs attention"
 * too), and an ended order whose Stripe card failed and who has not left
 * (sirahCardFailedOwesWhere), and `owedIds`: the students whose payments do
 * not reach the month (sirahOwedMonths). Never `planPaidIds`: the students whose
 * payment plan has the month paid (sirahPlanPaidTo). Display only: billing, revenue and access never
 * read this.
 */
export function sirahMonthOwingWhere(monthStart: Date, partner: string, now: Date, owedIds: string[], planPaidIds: string[]) {
  return {
    course: { slug: SIRAH_SLUG },
    ...INCLUDED_ORDERS,
    ...partnerOrderWhere(partner),
    NOT: FULL_SCHOLARSHIP_ORDERS,
    OR: [
      {
        cancelledAt: null,
        ...(planPaidIds.length ? { id: { notIn: planPaidIds } } : {}),
        OR: [
          // Owing by date.
          { nextBillingAt: { not: null, lte: monthStart }, OR: ENROLLED },
          // Unsettled payment: a failed Stripe renewal can leave nextBillingAt in
          // the future while it retries, and a receipt under review has not paid.
          { paymentState: { in: [...SIRAH_UNSETTLED_PAYMENT_STATES] }, OR: ENROLLED },
        ],
      },
      sirahCardFailedOwesWhere(now),
      ...(owedIds.length ? [{ id: { in: owedIds } }] : []),
    ],
  };
}

/** A payment proof a student sent for a manual payment, waiting for staff.
 * Never a card or PayPal payment, whatever its state. */
export const SIRAH_RECEIPTS_TO_APPROVE = {
  paymentState: "AWAITING_REVIEW",
  OR: [{ method: null }, { method: { notIn: ["STRIPE", "PAYPAL"] } }],
};

/** SIRAH_RECEIPTS_TO_APPROVE for one loaded order. */
export const sirahReceiptToApprove = (order: { method: string | null; paymentState: string }) =>
  order.paymentState === "AWAITING_REVIEW" && order.method !== "STRIPE" && order.method !== "PAYPAL";

export type SirahPayerSplit = { manual: number; stripe: number };

/** Unpaid students staff follow up themselves, and those on a Stripe card
 * (Stripe is retrying it, or it failed for good). */
export function sirahPayerSplit(orders: { method: string | null }[]): SirahPayerSplit {
  const stripe = orders.filter((order) => order.method === "STRIPE").length;
  return { manual: orders.length - stripe, stripe };
}

type OwingOrder = SirahLeftOrder &
  Parameters<typeof sirahIsFullScholarship>[0] & {
    paidCount: number;
    nextBillingAt: Date | string | null;
    cancelledAt: Date | string | null;
    /** The billing month's name when their payments do not reach it (sirahOwedMonths). */
    owedMonth: string | null;
    /** When their payment plan next has a month to pay (sirahPlanPaidTo). */
    planPaidTo: Date | string | null;
  };

/** Whether the payment plan has the billing month paid, whatever the order's own
 * date and payment state say: a plan payment changes neither. */
const planPaid = (order: Pick<OwingOrder, "planPaidTo">, monthStart: Date | string) =>
  !!order.planPaidTo && new Date(order.planPaidTo).getTime() > new Date(monthStart).getTime();

/** sirahMonthOwingWhere for one loaded order (excluded and archived records
 * are left to the list it is in). */
export function sirahOwesMonth(order: OwingOrder, monthStart: Date | string, now: Date | string) {
  if (sirahIsFullScholarship(order)) return false;
  if (sirahCardFailedOwes(order, now) || order.owedMonth) return true;
  const enrolled =
    ["ACTIVE", "COMPLETED"].includes(order.enrolmentState) ||
    (order.enrolmentState === "PENDING" && order.paidCount > 0);
  if (order.cancelledAt || !enrolled || planPaid(order, monthStart)) return false;
  return (
    SIRAH_UNSETTLED_PAYMENT_STATES.some((state) => state === order.paymentState) ||
    (!!order.nextBillingAt && new Date(order.nextBillingAt).getTime() <= new Date(monthStart).getTime())
  );
}

/**
 * The month part of the payment pill: "<Month> pending" from the due date
 * (sirahDueMonthStatus), or, when the date does not say so but the order owes
 * the billing month (sirahOwesMonth), that month's name, with `state` when a
 * payment is unsettled, to show beside it. Null when no month applies, as for an ended
 * enrolment that owes nothing, whatever due date is left on it, or for a payment
 * still unsettled when the plan has the month paid: its state shows alone.
 */
export function sirahMonthPill(
  order: OwingOrder,
  month: { name: string; start: Date | string },
  now: Date | string,
): { paid: true } | { paid: false; label: string; state?: string } | null {
  if (sirahHasLeft(order, now) || (sirahHasEnded(order, now) && !sirahCardFailedOwes(order, now))) return null;
  const due = sirahDueMonthStatus({ ...order, owedMonth: null }, now);
  if (due && !due.paid) return due;
  if (sirahOwesMonth(order, month.start, now))
    return {
      paid: false, label: `${month.name} pending`,
      ...(SIRAH_UNSETTLED_PAYMENT_STATES.some((state) => state === order.paymentState) ? { state: order.paymentState } : {}),
    };
  if (planPaid(order, month.start) && SIRAH_UNSETTLED_PAYMENT_STATES.some((state) => state === order.paymentState)) return null;
  return due;
}
