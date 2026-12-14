import type { CurrentCycle } from "@/lib/sirah/current-cycle";
import { formatSirahMoney } from "@/lib/sirah/catalog";
import { isManualMonthlyMethod } from "@/lib/sirah/standard-monthly";
import { STUDENT_ACCOUNT_HREF } from "@/lib/app/nav";

/* "Your monthly fee" on the student's Today: a summary of the cycle My account
 * already shows (lib/sirah/current-cycle.ts), with a link to that card, where
 * the receipt is uploaded through the existing evidence endpoint. Display
 * only: nothing here accepts a receipt or records a payment.
 *
 * Only for students who pay by receipt (Meezan Bank, JazzCash, EasyPaisa).
 * Card and PayPal students are charged automatically, and scholarship orders
 * have no payment method and no monthly cycle, so neither gets this tile. */

export const FEES_HREF = STUDENT_ACCOUNT_HREF;

export type StudentFee =
  | {
      state: "due";
      /** "December 2026" */
      month: string;
      /** "PKR 3,000" */
      amount: string;
      /** "7 Dec", or null when the date is unknown. */
      due: string | null;
      /** upload: a receipt can be sent from My account. support: staff record
       * this month (ledger plan), so the receipt goes to payment support. */
      action: "upload" | "support";
      /** The last receipt for this month was not accepted. */
      rejected: boolean;
    }
  | { state: "pending"; month: string; amount: string }
  | { state: "paid"; month: string | null; nextDue: string | null };

const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Karachi" });
const day = (iso: string | null) => (iso ? shortDay.format(new Date(iso)) : null);

/** The tile for the first manually paid monthly order, or null. */
export function studentFee(cycles: CurrentCycle[]): StudentFee | null {
  for (const cycle of cycles) {
    if (!isManualMonthlyMethod(cycle.method)) continue;
    if (cycle.state === "DUE") {
      if (cycle.route === "CARD_UPDATE") continue;
      return {
        state: "due",
        month: cycle.month,
        amount: formatSirahMoney(cycle.amountMinor, cycle.currency),
        due: day(cycle.dueAt),
        action: cycle.route === "MANUAL" ? "upload" : "support",
        rejected: cycle.rejected,
      };
    }
    if (cycle.state === "PENDING_VERIFICATION")
      return { state: "pending", month: cycle.month, amount: formatSirahMoney(cycle.amountMinor, cycle.currency) };
    if (cycle.state === "PAID") return { state: "paid", month: cycle.month, nextDue: day(cycle.nextDueAt) };
  }
  return null;
}
