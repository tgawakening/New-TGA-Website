/* Rows for the management register sheet (Google Sheets, tab "Students").
 *
 * Column ownership on that tab:
 *   A..O  system: written by the sync (this file decides what goes in them)
 *   P..U  managers: contact status, notes, expected pay date and amount.
 *         The sync never writes or clears these.
 *
 * Pure: no database and no Google API, so the write plan can be tested on its
 * own (scripts/test-sirah-register-sheet.ts). The match key between the sheet
 * and the database is the email in column C, trimmed and lowercased.
 */

import { currencyScale } from "./catalog";
import { sirahDueMonthStatus, sirahGraceAccessNote, sirahIsFullScholarship } from "./fee-status";
import { sirahHasLeft } from "./left-students";
import {
  sirahDisplayPaymentState,
  sirahNetReceivedMinor,
  sirahPendingRefundMinor,
  sirahRefundedAmountText,
} from "./refund-display";

export const REGISTER_SHEET_TAB = "Students";
/** Last system-owned column. Nothing at or after P is ever written. */
export const REGISTER_LAST_SYSTEM_COLUMN = "O";
export const REGISTER_NOT_IN_PANEL = "Not in panel (check)";
/** Never paid, no billing date, no payment attempt: not a student yet, so no
 * month is owed. Worded without "pending" so feeStatusBucket ignores it. */
export const REGISTER_AWAITING_FIRST_PAYMENT = "Awaiting first payment";

export type RegisterOrder = {
  createdAt: Date;
  countryName: string;
  phoneE164: string;
  plan: string;
  method: string | null;
  currency: string;
  amountMinor: number;
  paidMinor: number;
  refundedMinor: number;
  paidCount: number;
  pricingVersion: string;
  paymentState: string;
  enrolmentState: string;
  nextBillingAt: Date | null;
  /** With enrolmentState: whether the student has left (sirahHasLeft). */
  cancelledAt: Date | null;
  accessEndsAt: Date | null;
  leftType: string | null;
  leftReason: string | null;
  /** Staff "pay later" grace; shown as a suffix on column M while open. */
  graceAccessUntil?: Date | null;
  graceAccessReason?: string | null;
  hasMonthlyPlan: boolean;
  /** The billing month's name when their payments do not reach it (sirahOwedMonths). */
  owedMonth: string | null;
  /** When their payment plan next has a month to pay (sirahPlanPaidTo). */
  planPaidTo: Date | null;
  user: { fullName: string; email: string };
  events: { kind: string; amountMinor: number }[];
};

export type RegisterCell = string | number;

const METHOD_LABELS: Record<string, string> = {
  JAZZCASH: "JazzCash (manual)",
  BANK_TRANSFER: "Bank transfer (manual)",
  EASYPAISA: "EasyPaisa (manual)",
  STRIPE: "Card (Stripe)",
  PAYPAL: "PayPal",
};

export function registerMethodLabel(method: string | null) {
  return method ? (METHOD_LABELS[method] ?? method) : "-";
}

export function registerEmailKey(email: unknown) {
  return String(email ?? "").trim().toLowerCase();
}

/** Minor units to a number in the order's own currency (3 decimals for BHD / KWD). */
function money(minor: number, currency: string) {
  return minor / 10 ** currencyScale(currency);
}

/** Same wording as the admin pill's payment-state labels. */
function paymentStateText(state: string) {
  if (state === "PAID") return "Completed";
  if (state === "UNPAID") return "Pending payment";
  return state[0] + state.slice(1).toLowerCase().replaceAll("_", " ");
}

/**
 * Column M. The month-aware part (recurring students) is the admin pill's own
 * logic (lib/sirah/fee-status.ts); the earlier rules name states managers act
 * on differently. Orders no rule covers read like the pill's fallback.
 */
export function registerFeeStatus(order: RegisterOrder, now: Date) {
  // A student who has left owes nothing, so an old grace date promises nothing.
  if (sirahHasLeft(order, now)) return feeStatusText(order, now);
  // While staff grace is open: "<status> - access granted to 31 Dec 2026".
  return feeStatusText(order, now) + sirahGraceAccessNote(order, now);
}

function feeStatusText(order: RegisterOrder, now: Date) {
  if (sirahIsFullScholarship(order)) return "Scholarship (free)";
  if (sirahHasLeft(order, now)) return "Cancelled / refunded";
  if (order.method === null && order.plan === "ANNUAL") return "Annual (no monthly fee)";
  if (order.method === "STRIPE" && order.paymentState === "FAILED") return "Card declined";
  if (order.paymentState === "AWAITING_REVIEW") return "Receipt under review";
  const due = sirahDueMonthStatus(order, now);
  if (due) return due.paid ? "Up to date" : due.label;
  const state = sirahDisplayPaymentState(order);
  // `due` is null here, so there is no next billing date.
  if (order.paidCount === 0 && state === "UNPAID") return REGISTER_AWAITING_FIRST_PAYMENT;
  const refunded = sirahRefundedAmountText(order);
  let text = order.hasMonthlyPlan && state === "PAID" ? "Payment received" : paymentStateText(state);
  if (refunded && state === "PARTIALLY_REFUNDED") text = `${text}, ${refunded}`;
  else if (refunded && state === "REFUNDED") text = `${text} ${refunded}`;
  if (sirahPendingRefundMinor(order) > 0) text += " (refund pending)";
  return text;
}

/** Columns A..O for one order, in sheet order. */
export function registerRow(order: RegisterOrder, now: Date): RegisterCell[] {
  // Refunded matches the students CSV: verified refunds plus pending ones.
  const refundedMinor = order.refundedMinor + sirahPendingRefundMinor(order);
  return [
    order.user.fullName,
    order.countryName,
    order.user.email,
    // Written RAW, so the number stays text without a leading apostrophe.
    order.phoneE164,
    order.plan,
    registerMethodLabel(order.method),
    order.currency,
    money(order.amountMinor, order.currency),
    money(order.paidMinor, order.currency),
    money(refundedMinor, order.currency),
    money(sirahNetReceivedMinor(order), order.currency),
    order.paidCount,
    registerFeeStatus(order, now),
    order.paymentState,
    order.enrolmentState,
  ];
}

/** One order per email. A student with several orders is represented by a
 * live (not left, sirahHasLeft) one first, then the most recent. */
export function registerOrdersByEmail<T extends Pick<RegisterOrder, "createdAt" | "enrolmentState" | "cancelledAt" | "accessEndsAt" | "leftType" | "leftReason" | "method" | "paymentState" | "user">>(orders: T[], now: Date) {
  const ranked = [...orders].sort(
    (a, b) =>
      Number(sirahHasLeft(a, now)) - Number(sirahHasLeft(b, now)) ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const byEmail = new Map<string, T>();
  for (const order of ranked) {
    const key = registerEmailKey(order.user.email);
    if (key && !byEmail.has(key)) byEmail.set(key, order);
  }
  return byEmail;
}

export type RegisterSyncPlan = {
  /** values.batchUpdate ranges: A{row}:O{row} or M{row} only. */
  data: { range: string; values: RegisterCell[][] }[];
  /** Rows for values.append on A:O (new rows, so P..U start blank). */
  append: RegisterCell[][];
  updated: number;
  appended: number;
  flagged: number;
};

/**
 * The whole write for one sync. `columnC` is the sheet's column C as read
 * (index 0 is row 1, the header). `headerL` is the current L1 text.
 */
export function planRegisterSync(
  orders: RegisterOrder[],
  columnC: unknown[],
  now: Date,
  headerL?: unknown,
): RegisterSyncPlan {
  const tab = REGISTER_SHEET_TAB;
  const byEmail = registerOrdersByEmail(orders, now);
  const data: RegisterSyncPlan["data"] = [];
  const seen = new Set<string>();
  let updated = 0;
  let flagged = 0;
  if (headerL === "Months paid (est)")
    data.push({ range: `${tab}!L1`, values: [["Months paid"]] });
  columnC.forEach((cell, index) => {
    const row = index + 1;
    if (row === 1) return;
    const key = registerEmailKey(cell);
    if (!key) return;
    const order = byEmail.get(key);
    if (order) {
      seen.add(key);
      data.push({ range: `${tab}!A${row}:${REGISTER_LAST_SYSTEM_COLUMN}${row}`, values: [registerRow(order, now)] });
      updated++;
    } else {
      data.push({ range: `${tab}!M${row}`, values: [[REGISTER_NOT_IN_PANEL]] });
      flagged++;
    }
  });
  const append = [...byEmail]
    .filter(([key]) => !seen.has(key))
    // Oldest first, so new rows land in registration order.
    .sort(([, a], [, b]) => a.createdAt.getTime() - b.createdAt.getTime())
    .map(([, order]) => registerRow(order, now));
  return { data, append, updated, appended: append.length, flagged };
}
