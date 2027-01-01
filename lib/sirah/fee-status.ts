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
 * too. A student who has not paid for the current billing month
 * (`owedMonth`, from services/sirah-paid-through.service.ts) owes it whatever
 * the date or payment flag says: older monthly records keep "PAID" from an
 * earlier month. Payments on a staff plan do not move the next billing date, so
 * a later `planPaidTo` (sirahPlanPaidTo, same service) replaces it. Otherwise
 * null when the order has no next billing date.
 */
export function sirahDueMonthStatus(
  order: { nextBillingAt: Date | string | null; paidCount: number; owedMonth: string | null; planPaidTo: Date | string | null },
  now: Date | string,
): { paid: true } | { paid: false; label: string } | null {
  const owed = order.owedMonth ? { paid: false as const, label: `${order.owedMonth} pending` } : null;
  if (!order.nextBillingAt) return owed;
  const billed = new Date(order.nextBillingAt), planned = order.planPaidTo ? new Date(order.planPaidTo) : null;
  const due = planned && planned > billed ? planned : billed;
  if (due.getTime() <= new Date(now).getTime() || !(order.paidCount > 0 || planned))
    return { paid: false, label: `${dueMonth.format(due)} pending` };
  return owed ?? { paid: true };
}

/* ---------- Grace access ("pay later") ---------- */

const graceDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Karachi" });

/** The Pakistan calendar day staff chose, e.g. "31 Dec 2026" (graceAccessUntil
 * is the last instant of that day, so it reads back as the chosen date). */
export function sirahGraceAccessDate(until: Date | string) {
  return graceDay.format(new Date(until));
}

/**
 * Enrolment states a grace grant applies to: every state but CANCELLED.
 * PENDING is included on purpose: the renewal sweep moves a student who owes
 * back to PENDING once their access lapses, and that is who grace is for.
 */
export const SIRAH_GRACE_ENROLMENT_STATES = ["ACTIVE", "COMPLETED", "PENDING"];

/**
 * Whether a staff grace grant is open now: graceAccessUntil is in the future
 * and the enrolment is not CANCELLED (SIRAH_GRACE_ENROLMENT_STATES).
 * canAccessSirah adds the programme-end check before it grants access. Access
 * only: grace never changes payment, billing or revenue.
 */
export function sirahGraceAccessActive(
  order: { graceAccessUntil?: Date | string | null; enrolmentState: string },
  now: Date | string,
) {
  return Boolean(
    order.graceAccessUntil &&
      new Date(order.graceAccessUntil).getTime() > new Date(now).getTime() &&
      SIRAH_GRACE_ENROLMENT_STATES.includes(order.enrolmentState),
  );
}

/**
 * An open staff "pay later" grant at `now`: graceAccessUntil in the future on
 * an enrolment that is not CANCELLED, the Prisma form of sirahGraceAccessActive. A past date is no grant. Display only.
 */
export function sirahActiveGraceWhere(now: Date) {
  return {
    graceAccessUntil: { not: null, gt: now },
    enrolmentState: { in: SIRAH_GRACE_ENROLMENT_STATES },
  };
}

/**
 * The exact opposite of sirahActiveGraceWhere: no open "pay later" grant.
 * Spelled out rather than NOT { ... }: in SQL a comparison with an empty date
 * is NULL, so the orders with no grace date are listed by name.
 */
export function sirahNoActiveGraceWhere(now: Date) {
  return {
    OR: [
      { graceAccessUntil: null },
      { graceAccessUntil: { lte: now } },
      { enrolmentState: { notIn: SIRAH_GRACE_ENROLMENT_STATES } },
    ],
  };
}

/**
 * Appended to a fee status while grace is open:
 * " - access granted to 31 Dec 2026 (reason: Salary on the 25th)"; "" otherwise.
 * The reason is flattened to one line (line breaks and runs of spaces become
 * a single space) and left off when blank.
 */
export function sirahGraceAccessNote(
  order: { graceAccessUntil?: Date | string | null; graceAccessReason?: string | null; enrolmentState: string },
  now: Date | string,
) {
  if (!sirahGraceAccessActive(order, now) || !order.graceAccessUntil) return "";
  const reason = (order.graceAccessReason ?? "").replace(/\s+/g, " ").trim();
  return ` - access granted to ${sirahGraceAccessDate(order.graceAccessUntil)}${reason ? ` (reason: ${reason})` : ""}`;
}
