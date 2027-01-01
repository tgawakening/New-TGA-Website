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

import { addCycles, CYCLE_PAYMENTS, cycleGraceEnd, dueAfterPayments, orderCycle, type CycleFields } from "./billing-cycle";
import { flatAgreedMonthly, isManualMonthlyMethod, type StaffManagedSignals } from "./standard-monthly";

const CARD = ["STRIPE", "PAYPAL"];

/** How far ahead of its due date a manual monthly cycle may be paid. */
export const EARLY_PAY_WINDOW_DAYS = 10;

/** The due date the card shows for a monthly order: on the cohort cycle it
 * follows from the verified payment count, otherwise the stored next billing
 * date (app/dashboard/page.tsx shows this; the early-pay check compares it). */
export function shownDueDate(order: { plan: string; paidCount: number; cancelled: boolean; nextBillingAt: Date | null; cycle: CycleFields }) {
  if (order.plan !== "MONTHLY" || order.cancelled) return order.nextBillingAt;
  if (!orderCycle(order.cycle)) return order.nextBillingAt;
  if (order.paidCount < 1 || order.paidCount >= CYCLE_PAYMENTS) return order.paidCount < 1 ? order.nextBillingAt : null;
  return dueAfterPayments(order.cycle, order.paidCount);
}

/** The next payment date the account page shows: "Next renewal" on Payment
 * Status, "Next due" on the Payments tile and, through currentCycle, the
 * "Pay this month" card. Display only. A paid order shows its stored next
 * billing date: the one counted from cycleFirstDueAt reads a month ahead when
 * that first due date was stored a cycle late. Any other state keeps
 * shownDueDate, because a failed card renewal can leave the stored date a
 * cycle ahead. Null once all monthly payments are made. */
export function displayedDueDate(order: Parameters<typeof shownDueDate>[0] & { paymentState: string }) {
  const counted = shownDueDate(order);
  return order.paymentState === "PAID" && counted ? order.nextBillingAt ?? counted : counted;
}

export type EarlyPayInput = {
  plan: string;
  method: string | null;
  paymentState: string;
  enrolmentState: string;
  paidCount: number;
  cancelled: boolean;
  /** The order has a provider subscription (card / PayPal auto-renewal). */
  hasBillingProfile: boolean;
  /** The order has a staff ledger plan (those pay through payment support). */
  hasPaymentPlan: boolean;
  /** The agreed monthly amount (SirahOrder.amountMinor). */
  amountMinor: number;
  refundedMinor: number;
  archived: boolean;
  /** The amount of the last received payment event (flatAgreedMonthly). */
  lastPaymentMinor: number | null;
  /** Staff-managed arrangements (lib/sirah/standard-monthly.ts): pending
   * settlement, scholarship, sponsor. */
  signals: StaffManagedSignals;
  /** The stored SirahOrder.nextBillingAt. */
  nextBillingAt: Date | null;
  programmeEnd?: Date | null;
  cycle: CycleFields;
};

export type EarlyPay = { upcomingMonth: string; upcomingDueAt: string };

/** Whether a paid manual monthly student may send the receipt for their next
 * cycle now, before the sweep marks it due: from EARLY_PAY_WINDOW_DAYS before
 * the due date, and also once it has passed while the order still reads PAID.
 * Shared by the card (what to offer) and submitSirahEvidence (what to accept).
 * Never for a card / PayPal order or one with a provider subscription: those
 * renew on their own, so a manual payment could charge the month twice. Only
 * for a flat agreed amount with no ledger plan (flatAgreedMonthly): anything
 * else stays with staff. */
export function earlyPayEligible(order: EarlyPayInput, now: Date): EarlyPay | null {
  if (!isManualMonthlyMethod(order.method) || order.hasBillingProfile) return null;
  if (order.plan !== "MONTHLY" || order.paymentState !== "PAID" || order.enrolmentState !== "ACTIVE" || order.cancelled) return null;
  if (order.paidCount < 1 || order.paidCount >= CYCLE_PAYMENTS) return null;
  if (order.hasPaymentPlan) return null;
  const flat = flatAgreedMonthly({
    order: {
      plan: order.plan,
      method: order.method,
      providerSubscriptionId: null, // refused above (hasBillingProfile)
      amountMinor: order.amountMinor,
      refundedMinor: order.refundedMinor,
      cancelledAt: null, // refused above
      archivedAt: order.archived ? new Date(0) : null,
      paymentState: order.paymentState,
      enrolmentState: order.enrolmentState,
    },
    ledgerPlan: null,
    lastPaymentMinor: order.lastPaymentMinor,
    signals: order.signals,
  });
  if (!flat.ok) return null;
  const due = order.nextBillingAt;
  if (!due) return null;
  if (order.programmeEnd && order.programmeEnd <= now) return null;
  // The cycle the student is offered must be the one the card shows.
  const shown = shownDueDate({ ...order, nextBillingAt: due });
  if (!shown || shown.getTime() !== due.getTime()) return null;
  if (due.getTime() > now.getTime() + EARLY_PAY_WINDOW_DAYS * 86_400_000) return null;
  return { upcomingMonth: cycleMonthLabel(due), upcomingDueAt: due.toISOString() };
}

/** How far ahead to read a plan's periods, so a month payable early is there. */
export const planReceiptHorizon = (now: Date) => new Date(now.getTime() + EARLY_PAY_WINDOW_DAYS * 86_400_000);

/** The plan month a receipt pays: the oldest due one with money left to pay,
 * else the next one from EARLY_PAY_WINDOW_DAYS before it is due. Shared by the
 * card (what to offer) and the server (what to accept and record). */
export function planPeriodToPay<T extends LedgerPeriod>(periods: T[], now: Date, programmeEnd?: Date | null): T | null {
  const open = periods.find((p) => p.paidMinor < p.amountMinor);
  if (!open || open.dueAt > planReceiptHorizon(now)) return null;
  return open.dueAt > now && programmeEnd && programmeEnd <= open.dueAt ? null : open;
}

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
  /** The order has locked payment terms (SirahOrder.terms). The receipt
   * endpoint refuses an order without them, and staff record such an order's
   * months in the ledger (paysMonthlyInApp), so it never gets the upload. */
  hasTerms: boolean;
  amountMinor: number;
  currency: string;
  /** The next (or owed) due date to show (displayedDueDate). */
  nextDueAt: Date | null;
  accessEndsAt: Date | null;
  /** The start of the current billing month when their payments do not reach
   * it (services/sirah-paid-through.service.ts); null when they do. */
  owedSince?: Date | null;
  cycle: CycleFields;
  /** Ledger plan periods, when staff manage this order's months on a plan. */
  ledger?: LedgerPeriod[] | null;
  /** For early payment (earlyPayEligible); absent means not offered. */
  early?: Pick<EarlyPayInput, "hasPaymentPlan" | "refundedMinor" | "archived" | "lastPaymentMinor" | "signals" | "nextBillingAt" | "programmeEnd">;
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
      /** The next cycle may be paid now by receipt (manual payers only). */
      earlyPay: EarlyPay | null;
    }
  | { state: "PAID_IN_FULL" }
  | { state: "PROGRAMME_PAID" }
);

/** What one month's receipt pays on an order the receipt endpoint accepts
 * (manual method, no ledger plan): the agreed monthly amount, which is the
 * amount the "Pay this month" card shows as due (currentCycle) and the amount
 * an early receipt covers (earlyPayEligible requires a flat agreed amount).
 * submitSirahEvidence records this as the claimed amount instead of a figure
 * the student types; admin approval still records its own verified amount. */
export function manualReceiptDueMinor(order: { amountMinor: number }) {
  return order.amountMinor;
}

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

export function ledgerMonthLabel(periodMonth: string) {
  const [y, m] = periodMonth.split("-").map(Number);
  return cycleMonthLabel(new Date(Date.UTC(y, m - 1, 15)));
}

/** The current cycle of one order, or null when it has no monthly cycle to
 * show here (never paid yet: the registration page takes the first payment;
 * cancelled, completed or refunded). */
export function currentCycle(order: CurrentCycleInput, now: Date): CurrentCycle | null {
  // Staff can let a student in from their plan without a counted payment.
  if (order.cancelled || (order.paidCount < 1 && !order.ledger)) return null;
  if (!["ACTIVE", "PENDING"].includes(order.enrolmentState)) return null;
  if (["REFUNDED", "REFUND_PENDING"].includes(order.paymentState)) return null;
  const base = { orderId: order.id, method: order.method };
  if (order.plan !== "MONTHLY") return order.paymentState === "PAID" ? { ...base, state: "PAID_IN_FULL" } : null;

  const money = { amountMinor: order.amountMinor, currency: order.currency };

  // Staff-managed ledger plan: its periods decide what is owed, and a receipt
  // is for one of them (services/sirah-plan-receipt.service.ts).
  if (order.ledger && isManualMonthlyMethod(order.method)) {
    const open = planPeriodToPay(order.ledger, now, order.early?.programmeEnd);
    if (order.paymentState === "AWAITING_REVIEW") {
      const sent = open ?? order.ledger.at(-1);
      return {
        ...base,
        state: "PENDING_VERIFICATION",
        month: sent ? ledgerMonthLabel(sent.periodMonth) : "this month",
        dueAt: iso(sent?.dueAt),
        amountMinor: open ? open.amountMinor - open.paidMinor : order.amountMinor,
        currency: order.currency,
      };
    }
    // A receipt turned down is asked for again, even before the month is due.
    const rejected = order.paymentState === "REJECTED";
    const owed = open && (open.dueAt <= now || rejected) ? open : null;
    if (owed)
      return {
        ...base,
        state: "DUE",
        route: "MANUAL",
        month: ledgerMonthLabel(owed.periodMonth),
        dueAt: iso(owed.dueAt),
        graceEndsAt: null,
        paused: order.enrolmentState === "PENDING",
        rejected,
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
      earlyPay: open && { upcomingMonth: ledgerMonthLabel(open.periodMonth), upcomingDueAt: open.dueAt.toISOString() },
    };
  }

  const due = order.nextDueAt;
  const month = due ? cycleMonthLabel(due) : "this month";
  const graceEndsAt = due ? iso(cycleGraceEnd(order.cycle, due) ?? order.accessEndsAt) : iso(order.accessEndsAt);

  if (order.paymentState === "PAID") {
    // Paid from an earlier month only. The order still reads PAID, so the
    // receipt endpoint would refuse one: it goes to payment support.
    const owes = order.owedSince
      ? {
          ...base, state: "DUE" as const, route: "SUPPORT" as const, month: cycleMonthLabel(order.owedSince), dueAt: iso(order.owedSince),
          graceEndsAt: null, paused: order.enrolmentState === "PENDING", rejected: false, failed: false, ...money,
        }
      : null;
    if (!due) return owes ?? { ...base, state: "PROGRAMME_PAID" };
    const autoCharge = CARD.includes(order.method || "") && order.hasBillingProfile;
    // Early payment is a receipt upload too, so it needs locked terms.
    const earlyPay = !autoCharge && order.hasTerms && order.early ? earlyPayEligible({ ...order, ...order.early }, now) : null;
    // Once the stored date has passed, the card itself takes this month's receipt.
    if (owes && !(earlyPay && due <= now)) return owes;
    return {
      ...base,
      state: "PAID",
      month: cycleMonthLabel(previousCycleStart(due, order.cycle)),
      nextDueAt: iso(due),
      autoCharge,
      // Only the cycle the card shows as next due, never a later one.
      earlyPay: earlyPay && earlyPay.upcomingDueAt === iso(due) ? earlyPay : null,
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
    // Bank transfer / JazzCash / EasyPaisa with locked terms: a receipt for
    // this cycle, through the same endpoint the registration page uses. With
    // no locked terms that endpoint refuses the receipt and staff record the
    // month in the ledger (paysMonthlyInApp), so the student is sent to
    // payment support rather than to a form that cannot be submitted.
    if (isManualMonthlyMethod(order.method)) return { ...owed, route: order.hasTerms ? "MANUAL" : "SUPPORT" };
    // Card / PayPal renew on their own subscription. A failed renewal is
    // retried by the provider on the same subscription: the student updates
    // the card; a second, separate charge is never offered here.
    if (CARD.includes(order.method || "") && order.hasBillingProfile) return { ...owed, route: "CARD_UPDATE" };
    return { ...owed, route: "SUPPORT" };
  }
  return null;
}
