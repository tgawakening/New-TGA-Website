import { formatSirahMoney } from "./catalog";
import type { CurrentCycle } from "./current-cycle";

/* Why a student's Sīrah classroom is closed, for the notice on Today, Classes
 * and the Classroom (components/app/access-paused-notice.tsx).
 *
 * Display only. This runs after the access check (canAccessSirahWithPlan) has
 * already said no, and only picks the words and the link the student sees. It
 * never opens anything: what is unlocked is decided by the access check alone.
 *
 * Reads the latest non-archived Sīrah order, the same one the access check
 * reads, and that order's current cycle (lib/sirah/current-cycle.ts), so the
 * month and amount match the "Pay this month" card on My account. */

export type AccessPausedOrder = {
  paymentState: string;
  enrolmentState: string;
  paidCount: number;
  cancelled: boolean;
  accessEndsAt: Date | null;
  programmeEnd: Date | null;
  /** A scholarship application order: no payment is owed to open it. */
  scholarship: boolean;
};

export type AccessPaused =
  /** Was enrolled and paying; this month's fee is unpaid past the grace day. */
  | {
      reason: "LAPSED";
      /** "December 2026", or null when the month is not known. */
      month: string | null;
      /** "PKR 3,000.00", or null when the amount is not known. */
      amount: string | null;
      /** The last receipt for this month was not accepted. */
      rejected: boolean;
      /** The last card / PayPal charge did not go through. */
      failed: boolean;
    }
  /** A receipt was sent and the team is verifying it. */
  | { reason: "VERIFYING"; month: string | null; first: boolean }
  /** A card / PayPal payment is still being processed by the provider. */
  | { reason: "PROCESSING" }
  /** Registered, but the first payment has not been made or accepted yet. */
  | { reason: "FIRST_PAYMENT"; rejected: boolean; failed: boolean }
  /** A scholarship application that staff have not approved yet. */
  | { reason: "UNDER_REVIEW" }
  | { reason: "CANCELLED" }
  | { reason: "REFUNDED" }
  | { reason: "ENDED" }
  /** No Sīrah order on this account. */
  | { reason: "NO_ORDER" }
  /** Closed for a reason this screen cannot name (for example paused by staff). */
  | { reason: "PAUSED" };

const UNPAID = ["UNPAID", "REJECTED", "FAILED"];

/** The reason to show a student whose classroom access check said no. */
export function accessPausedReason(order: AccessPausedOrder | null, cycle: CurrentCycle | null, now: Date): AccessPaused {
  if (!order) return { reason: "NO_ORDER" };
  if (order.cancelled || order.enrolmentState === "CANCELLED") return { reason: "CANCELLED" };
  if (["REFUNDED", "REFUND_PENDING"].includes(order.paymentState)) return { reason: "REFUNDED" };
  if (order.programmeEnd && order.programmeEnd <= now) return { reason: "ENDED" };

  if (order.paymentState === "AWAITING_REVIEW") {
    const month = cycle?.state === "PENDING_VERIFICATION" ? cycle.month : null;
    return { reason: "VERIFYING", month, first: order.paidCount < 1 && !cycle };
  }
  if (order.paymentState === "PROCESSING") return { reason: "PROCESSING" };

  // A student let in from a staff payment plan has a month owed, not a first payment.
  if (order.paidCount < 1 && cycle?.state !== "DUE") {
    if (order.scholarship) return { reason: "UNDER_REVIEW" };
    return { reason: "FIRST_PAYMENT", rejected: order.paymentState === "REJECTED", failed: order.paymentState === "FAILED" };
  }

  // Paid at least once: a month owed now is the reason access paused.
  if (cycle?.state === "DUE")
    return {
      reason: "LAPSED",
      month: cycle.month,
      amount: formatSirahMoney(cycle.amountMinor, cycle.currency),
      rejected: cycle.rejected,
      failed: cycle.failed,
    };
  const lapsed = order.accessEndsAt !== null && order.accessEndsAt <= now;
  if (UNPAID.includes(order.paymentState) || (lapsed && order.enrolmentState === "ACTIVE")) {
    // Before the sweep marks the month due, the order still reads PAID and
    // the card offers the owed month as an early payment: name that month.
    const month = cycle?.state === "PAID" ? (cycle.earlyPay?.upcomingMonth ?? null) : null;
    return {
      reason: "LAPSED",
      month,
      amount: null,
      rejected: order.paymentState === "REJECTED",
      failed: order.paymentState === "FAILED",
    };
  }
  return { reason: "PAUSED" };
}
