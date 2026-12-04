/* "Pay this month": which monthly cycle a Sīrah student owes now, worked out
 * on the server from the order's stored state (app/dashboard/page.tsx).
 *
 * Pure functions only. This never takes a payment and never decides whether
 * one is accepted: the existing endpoints do that. A receipt is accepted only
 * while the order itself is unpaid (UNPAID / REJECTED / FAILED, checked
 * atomically with its revision in submitSirahEvidence), and a card checkout
 * only for an order with no provider subscription (startSirahCheckout). This
 * module only says which of those states the student is in, so the page shows
 * the matching screen.
 *
 * Months are named by the cycle's due date in the Pakistan calendar
 * (lib/sirah/billing-cycle.ts): the cycle due on 7 December is "December 2026". */

import { addCycles, cycleGraceEnd, orderCycle, type CycleFields } from "./billing-cycle";

const MANUAL = ["BANK_TRANSFER", "JAZZCASH"];
const CARD = ["STRIPE", "PAYPAL"];

export type LedgerPeriod = { periodMonth: string; dueAt: Date; amountMinor: number; paidMinor: number };

export type CurrentCycleInput = {
  id: string;
  plan: string;
  method: string | null;
  paymentState: string;
  enrolmentState: string;
  paidCount: number;
  cancelled: boolean;
  /** The order has a provider subscription (card / PayPal auto-renewal). */
  hasBillingProfile: boolean;
  amountMinor: number;
  currency: string;
  /** The next (or owed) due date, as the dashboard already computes it. */
  nextDueAt: Date | null;
  accessEndsAt: Date | null;
  cycle: CycleFields;
  /** Ledger plan periods, when staff manage this order's months on a plan. */
  ledger?: LedgerPeriod[] | null;
};

type Money = { amountMinor: number; currency: string };

export type CurrentCycle = { orderId: string; method: string | null } & (
  | ({
      state: "DUE";
      /** How this cycle can be paid from the account page. */
      route: "MANUAL" | "CARD_UPDATE" | "SUPPORT";
      month: string;
      dueAt: string | null;
      /** Last moment of access while unpaid (grace), if known. */
      graceEndsAt: string | null;
      paused: boolean;
      rejected: boolean;
      failed: boolean;
    } & Money)
  | ({ state: "PENDING_VERIFICATION"; month: string; dueAt: string | null } & Money)
  | { state: "PROCESSING" }
  | {
      state: "PAID";
      month: string | null;
      nextDueAt: string | null;
      /** A card / PayPal subscription charges the next cycle by itself. */
      autoCharge: boolean;
    }
  | { state: "PAID_IN_FULL" }
  | { state: "PROGRAMME_PAID" }
);

/** "December 2026" for an instant, in the Pakistan calendar. */
export function cycleMonthLabel(d: Date) {
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "Asia/Karachi" }).format(d);
}

/** The cycle just before `next`: on the cohort cycle exactly one cycle back,
 * otherwise (legacy anniversary orders) the calendar month before. */
function previousCycleStart(next: Date, cycle: CycleFields) {
  const c = orderCycle(cycle);
  if (c) return addCycles(next, -1, c);
  const d = new Date(next.getTime() + 5 * 3600 * 1000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1, 12));
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function ledgerMonthLabel(periodMonth: string) {
  const [y, m] = periodMonth.split("-").map(Number);
  return cycleMonthLabel(new Date(Date.UTC(y, m - 1, 15)));
}

/** The current cycle of one order, or null when it has no monthly cycle to
 * show here (never paid yet: the registration page takes the first payment;
 * cancelled, completed or refunded). */
export function currentCycle(order: CurrentCycleInput, now: Date): CurrentCycle | null {
  if (order.cancelled || order.paidCount < 1) return null;
  if (!["ACTIVE", "PENDING"].includes(order.enrolmentState)) return null;
  if (["REFUNDED", "REFUND_PENDING"].includes(order.paymentState)) return null;
  const base = { orderId: order.id, method: order.method };
  if (order.plan !== "MONTHLY") return order.paymentState === "PAID" ? { ...base, state: "PAID_IN_FULL" } : null;

  const money = { amountMinor: order.amountMinor, currency: order.currency };

  // Staff-managed ledger plan: its periods decide what is owed. The order
  // stays PAID, so the receipt endpoint would refuse a submission; the
  // student sends the receipt to payment support, who record it.
  if (order.ledger && MANUAL.includes(order.method || "")) {
    const owed = order.ledger.find((p) => p.dueAt <= now && p.paidMinor < p.amountMinor);
    if (owed)
      return {
        ...base,
        state: "DUE",
        route: "SUPPORT",
        month: ledgerMonthLabel(owed.periodMonth),
        dueAt: iso(owed.dueAt),
        graceEndsAt: null,
        paused: order.enrolmentState === "PENDING",
        rejected: false,
        failed: false,
        amountMinor: owed.amountMinor - owed.paidMinor,
        currency: order.currency,
      };
    const paid = [...order.ledger].reverse().find((p) => p.dueAt <= now);
    const upcoming = order.ledger.find((p) => p.dueAt > now);
    return {
      ...base,
      state: "PAID",
      month: paid ? ledgerMonthLabel(paid.periodMonth) : null,
      nextDueAt: iso(upcoming?.dueAt ?? order.nextDueAt),
      autoCharge: false,
    };
  }

  const due = order.nextDueAt;
  const month = due ? cycleMonthLabel(due) : "this month";
  const graceEndsAt = due ? iso(cycleGraceEnd(order.cycle, due) ?? order.accessEndsAt) : iso(order.accessEndsAt);

  if (order.paymentState === "PAID") {
    if (!due) return { ...base, state: "PROGRAMME_PAID" };
    return {
      ...base,
      state: "PAID",
      month: cycleMonthLabel(previousCycleStart(due, order.cycle)),
      nextDueAt: iso(due),
      autoCharge: CARD.includes(order.method || "") && order.hasBillingProfile,
    };
  }
  if (order.paymentState === "AWAITING_REVIEW")
    return { ...base, state: "PENDING_VERIFICATION", month, dueAt: iso(due), ...money };
  if (order.paymentState === "PROCESSING") return { ...base, state: "PROCESSING" };

  if (["UNPAID", "REJECTED", "FAILED"].includes(order.paymentState)) {
    const owed = {
      ...base,
      state: "DUE" as const,
      month,
      dueAt: iso(due),
      graceEndsAt,
      paused: order.enrolmentState === "PENDING",
      rejected: order.paymentState === "REJECTED",
      failed: order.paymentState === "FAILED",
      ...money,
    };
    // Bank transfer / JazzCash: a receipt for this cycle, through the same
    // endpoint the registration page uses.
    if (MANUAL.includes(order.method || "")) return { ...owed, route: "MANUAL" };
    // Card / PayPal renew on their own subscription. A failed renewal is
    // retried by the provider on the same subscription: the student updates
    // the card; a second, separate charge is never offered here.
    if (CARD.includes(order.method || "") && order.hasBillingProfile) return { ...owed, route: "CARD_UPDATE" };
    return { ...owed, route: "SUPPORT" };
  }
  return null;
}
