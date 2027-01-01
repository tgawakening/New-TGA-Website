import { ARCHIVED_ORDERS, EXCLUDED_ORDERS, INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import "server-only";
import type { SirahOrder } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { FULL_SCHOLARSHIP_ORDERS } from "@/lib/sirah/scholarship-application";
import { partnerOrderWhere } from "@/lib/sirah/partners";
import { sirahActiveGraceWhere, sirahGraceAccessActive, sirahIsFullScholarship } from "@/lib/sirah/fee-status";
import { SIRAH_RECEIPTS_TO_APPROVE, SIRAH_UNSETTLED_PAYMENT_STATES, sirahMonthOwingWhere, sirahOwesMonth, sirahPayerSplit, sirahReceiptToApprove } from "@/lib/sirah/month-owing";
import { sirahCardFailed, sirahHasLeft, sirahIsClosed, sirahLeftBreakdown, sirahLeftGroup, sirahLeftWhere, sirahNeedsAttentionWhere, type SirahLeftGroup, type SirahStandingFilter } from "@/lib/sirah/left-students";
import { dueAfterPayments } from "@/lib/sirah/billing-cycle";
import { paymentPlanPeriods } from "@/lib/sirah/payment-plan";
import { auditSirah, SirahError } from "./sirah-registration.service";
import { canAccessSirahWithPlan, type SirahReadDb } from "./sirah-plan-access.service";
import { sirahOwedMonths, sirahPlanPaidIds, sirahPlanPaidTo } from "./sirah-paid-through.service";
import { currentSirahBillingMonth } from "./sirah-cohort.service";

export const sirahGroupStatusSchema = z
  .object({ orderId: z.string().min(1).max(64), added: z.boolean() })
  .strict();

/**
 * Staff-confirmed "added to the course group" marker. It writes only
 * groupAddedAt / groupAddedBy plus an audit row. It deliberately does not bump
 * `revision`, so a concurrent payment action is never forced to reload, and it
 * never touches payment, enrolment or invitation state.
 */
export async function setSirahGroupAdded(
  input: z.infer<typeof sirahGroupStatusSchema>,
  actor: string,
) {
  const order = await prisma.sirahOrder.findFirst({
    where: { id: input.orderId, course: { slug: SIRAH_SLUG }, archivedAt: null },
    select: { id: true, groupAddedAt: true },
  });
  if (!order) throw new SirahError("Registration not found.", 404);
  if (!!order.groupAddedAt === input.added)
    return { changed: false, added: input.added, groupAddedAt: order.groupAddedAt };
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    // Conditional on the current state: a double-click or two staff toggling
    // at once records the change exactly once.
    const changed = await tx.sirahOrder.updateMany({
      where: {
        id: order.id,
        groupAddedAt: input.added ? null : { not: null },
      },
      data: input.added
        ? { groupAddedAt: now, groupAddedBy: actor }
        : { groupAddedAt: null, groupAddedBy: null },
    });
    if (!changed.count)
      return { changed: false, added: input.added, groupAddedAt: null };
    await auditSirah(tx, order.id, actor, input.added ? "GROUP_ADDED" : "GROUP_REMOVED", {
      previouslyAddedAt: order.groupAddedAt?.toISOString() ?? null,
    });
    return {
      changed: true,
      added: input.added,
      groupAddedAt: input.added ? now : null,
    };
  });
}

/** Active students: enrolled with course access (ACTIVE or COMPLETED), not
 * cancelled, archived or excluded. Paying and full-scholarship alike. */
export const sirahActiveStudents = {
  course: { slug: SIRAH_SLUG },
  ...INCLUDED_ORDERS,
  enrolmentState: { in: ["ACTIVE", "COMPLETED"] },
  cancelledAt: null,
};

/** Where a registration stands on the Overview: exactly one of these each, so
 * the groups always add up to the total. */
export type SirahStanding =
  /** Can open the course: paid up, full scholarship, open "pay later" grant, or
   * the month is due and their access has not lapsed yet (before the grace day). */
  | "PAID" | "SCHOLARSHIP" | "PAY_LATER" | "DUE"
  /** Has left (lib/sirah/left-students.ts). */
  | "LEFT"
  /** Owes a fee and cannot open the course: manual unpaid, Stripe retrying, or
   * a card that failed for good. */
  | "PENDING"
  /** Cannot open the course, has not left, and nothing on record says they owe:
   * something is wrong with the record, and staff should look. Normally none. */
  | "CHECK";

/** An order with the month its payments do not reach (sirahOwedMonths), or null,
 * and when its payment plan next has a month to pay (sirahPlanPaidTo), or null. */
export type SirahStandingOrder = SirahOrder & { owedMonth: string | null; planPaidTo: Date | null };

/** Payments were stopped, but access is still open: is this month paid? Such an
 * order has no next billing date, so it is worked out from the payments made. */
function stoppedOwesMonth(order: SirahOrder, monthStart: Date) {
  if (SIRAH_UNSETTLED_PAYMENT_STATES.some((state) => state === order.paymentState)) return true;
  const due = order.plan === "MONTHLY" && order.paidCount < 12 ? dueAfterPayments(order, order.paidCount) : null;
  return Boolean(due && due <= monthStart);
}

/** Whether a student whose payments are not stopped, and who has no access,
 * owes a fee: an unsettled payment, a month due or not paid for, or a ledger plan month unpaid. */
async function owesFee(order: SirahStandingOrder, now: Date, db: SirahReadDb) {
  if (sirahIsFullScholarship(order) || ["REFUNDED", "REFUND_PENDING"].includes(order.paymentState)) return false;
  if (order.owedMonth || order.paymentState !== "PAID" || (order.nextBillingAt && order.nextBillingAt <= now)) return true;
  const plan = await db.sirahPaymentPlan.findUnique({ where: { orderId: order.id }, include: { periods: { include: { payments: true } } } });
  if (plan && paymentPlanPeriods(plan, plan.periods, now).some((period) => period.dueAt <= now && period.paidMinor < period.amountMinor)) return true;
  // No due date on the order: its paid months have run out.
  return !order.nextBillingAt && order.plan === "MONTHLY" && order.paidCount < 12 && Boolean(order.accessEndsAt && order.accessEndsAt <= now);
}

/**
 * The standing of one order at `now`. Access is canAccessSirahWithPlan, the
 * classroom's own rule, asked for PENDING enrolments too: the renewal sweep
 * moves a student who owes to PENDING, and a "pay later" grant lets them back
 * in without changing that. Display only: access itself never reads this.
 */
export async function sirahStanding(order: SirahStandingOrder, monthStart: Date, now: Date, db: SirahReadDb = prisma): Promise<SirahStanding> {
  if (sirahHasLeft(order, now)) return "LEFT";
  const closed = sirahIsClosed(order);
  if (!(await canAccessSirahWithPlan(order, now, db)))
    return closed ? (sirahCardFailed(order) ? "PENDING" : "LEFT") : (await owesFee(order, now, db)) ? "PENDING" : "CHECK";
  if (sirahIsFullScholarship(order)) return "SCHOLARSHIP";
  const everPaid = order.paidCount > 0 || order.paymentState === "PAID";
  if (order.enrolmentState !== "PENDING" && everPaid && !(closed ? stoppedOwesMonth(order, monthStart) : sirahOwesMonth(order, monthStart, now))) return "PAID";
  return sirahGraceAccessActive(order, now) ? "PAY_LATER" : "DUE";
}

/** "To chase": a fee is missing and staff can follow it up. Not a student whose
 * receipt is waiting for approval, nor one who owes nothing. */
function toChase(order: SirahOrder, standing: SirahStanding) {
  return (standing === "PENDING" || standing === "DUE") &&
    !sirahReceiptToApprove(order) && !sirahIsFullScholarship(order) &&
    !["REFUNDED", "REFUND_PENDING"].includes(order.paymentState);
}

/**
 * The orders behind an Overview card, for the Students list it opens: the same
 * rule on both, so they always agree. Every record of the partner's students;
 * the list's own filters leave out excluded and archived ones.
 */
export async function sirahStandingIds(
  want: SirahStandingFilter | "TO_CHASE" | { left: SirahLeftGroup },
  partner: string,
  now: Date,
) {
  const { start } = await currentSirahBillingMonth(now);
  const where = { course: { slug: SIRAH_SLUG }, ...partnerOrderWhere(partner) };
  const [found, owed, paidTo] = await Promise.all([prisma.sirahOrder.findMany({ where }), sirahOwedMonths(where, start, now), sirahPlanPaidTo(where, start, now)]);
  const orders = found.map((order) => ({ ...order, owedMonth: owed.get(order.id) ?? null, planPaidTo: paidTo.get(order.id) ?? null }));
  const standings = await Promise.all(orders.map((order) => sirahStanding(order, start, now)));
  const group = typeof want === "object" ? want.left : want === "REASON_TO_SET" ? "NOT_MARKED" : null;
  return orders.filter((order, i) =>
    want === "TO_CHASE" ? toChase(order, standings[i])
      : want === "OWES_NO_ACCESS" ? standings[i] === "PENDING"
      : want === "TO_CHECK" ? standings[i] === "CHECK"
        : standings[i] === "LEFT" && (!group || sirahLeftGroup(order) === group),
  ).map((order) => order.id);
}

/**
 * The two sets behind the Overview revenue card. `pending` is the active
 * paying students (full scholarships excluded)
 * whose next billing date is on or before the month's billing day, so they
 * still owe this month, or whose payment is unsettled
 * (SIRAH_UNSETTLED_PAYMENT_STATES). paymentState is not otherwise required,
 * as some paying students carry a stale UNPAID flag. `paid` is the monthly
 * payers whose next billing date is past `monthStart` (this billing month's
 * billing day, 00:00 Pakistan time) and whose payment is not unsettled; it
 * needs a payment on record, since its fee is booked as this month's
 * revenue. The two sets never overlap. The "<month> paid" card is wider
 * (every active payer who does not owe, annual payers included), and so is
 * the "To chase" card (lapsed access included, sirahMonthOwingWhere):
 * see sirahOverviewCounts. `owedIds` (sirahOwedMonths) are students whose
 * payments do not reach the month: pending, never paid, whatever their date.
 * `planPaidIds` (sirahPlanPaidIds) have the month paid on their payment plan:
 * never pending. `paidOnPlan` is those of them the order's own date or payment
 * state would still have put in `pending`; `paid` has the others already.
 */
export function sirahBillingMonthSets(monthStart: Date, partner = "all", owedIds: string[] = [], planPaidIds: string[] = []) {
  const activePaying = { ...sirahActiveStudents, ...partnerOrderWhere(partner), NOT: FULL_SCHOLARSHIP_ORDERS };
  const owing = [
    { nextBillingAt: { not: null, lte: monthStart } },
    { paymentState: { in: [...SIRAH_UNSETTLED_PAYMENT_STATES] } },
    ...(owedIds.length ? [{ id: { in: owedIds } }] : []),
  ];
  return {
    paid: {
      ...activePaying,
      paidCount: { gt: 0 },
      nextBillingAt: { not: null, gt: monthStart },
      paymentState: { notIn: [...SIRAH_UNSETTLED_PAYMENT_STATES] },
      ...(owedIds.length ? { id: { notIn: owedIds } } : {}),
    },
    pending: {
      ...activePaying,
      ...(planPaidIds.length ? { id: { notIn: planPaidIds } } : {}),
      OR: owing,
    },
    paidOnPlan: { ...activePaying, id: { in: planPaidIds }, OR: owing },
  };
}

/**
 * Overview counts over Sīrah registrations (same scope as Students).
 * `monthStart`: the billing month's start; defaults to the current one.
 * `partner`: whose students to count, as a partner filter value
 * (lib/sirah/partners.ts). The default, "direct", is TGA's own students
 * (no partnerCode): referral-partner students are counted only per partner,
 * never in the main Overview cards. `excluded` and `archived` are housekeeping
 * totals and cover every record.
 *
 * `withAccess` = students who can open the course right now (sirahStanding).
 *   The Overview "Active students" card. Always exactly
 *   accessPaid + accessScholarships + accessPayLater + accessDue, and
 *   total = withAccess + owesNoAccess + left + toCheck.
 *   The cards show these, not paidThisMonth / scholarships /
 *   pendingGraceThisMonth, which include students without access.
 * `active` = enrolment ACTIVE or COMPLETED, with or without access (it keeps
 *   the month reconciliation below and the Partners totals):
 *   active = activePaying + scholarships
 *   activePaying = paidThisMonth + (active payers who still owe this month)
 * `pendingThisMonth` is wider than that last term: every paying student who
 * owes the month, including those whose access has lapsed for non-payment
 * (sirahMonthOwingWhere), so it matches the "<Month> pending" pills in the
 * Students list. `paidThisMonth` is unchanged: active payers who do not owe.
 * `pendingGraceThisMonth` is the part of `pendingThisMonth` with an open staff
 * "pay later" grant (sirahActiveGraceWhere at `now`): they owe but have an
 * arrangement; the rest are to chase. An expired grant counts as to chase.
 * `pending` = registered, payment not complete, and not left (sirahLeftWhere).
 *   The month sets need no such rule: they require cancelledAt null.
 * `needsReview` = sirahNeedsAttentionWhere, as the "Needs attention" list.
 * `receiptsToApprove` = only proofs of a manual payment waiting for staff.
 * `owesNoAccess` = the "Pending" card: students who owe a fee and cannot open
 *   the course, a card that failed for good included.
 * `toCheck` = no access, not left, and nothing owed on record. Normally 0; the
 *   Overview shows it only when it is not.
 * `toChase` = those, and anyone due whose access is still open, less receipts
 *   waiting for approval. The splits say who is on a Stripe card.
 * `left` = students who have left; `leftBreakdown` sums to it.
 * Each has a matching Students list (sirahStandingIds).
 */
export async function sirahOverviewCounts(monthStart?: Date, partner = "direct", now = new Date()) {
  monthStart ??= (await currentSirahBillingMonth()).start;
  const source = partnerOrderWhere(partner);
  // Records a super admin excluded as test / junk do not count.
  const scope = { course: { slug: SIRAH_SLUG }, ...INCLUDED_ORDERS, ...source };
  const active = { ...sirahActiveStudents, ...source };
  const paidActive = {
    ...scope,
    paymentState: "PAID",
    enrolmentState: { in: ["ACTIVE", "COMPLETED"] },
  };
  const owed = await sirahOwedMonths(scope, monthStart, now), owedIds = [...owed.keys()];
  const paidTo = await sirahPlanPaidTo(scope, monthStart, now), planPaidIds = sirahPlanPaidIds(paidTo, monthStart);
  const month = sirahBillingMonthSets(monthStart, partner, owedIds, planPaidIds);
  const [
    found, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    activeCount, scholarships, activeOwing, pendingThisMonth, pendingGraceThisMonth,
    receiptsToApprove,
  ] =
    await Promise.all([
      prisma.sirahOrder.findMany({ where: scope }),
      prisma.sirahOrder.count({ where: { ...scope, paymentState: "PAID" } }),
      prisma.sirahOrder.count({
        where: {
          ...scope,
          NOT: FULL_SCHOLARSHIP_ORDERS,
          // A cancelled student whose access lapsed is PENDING too, but has left.
          AND: [{ NOT: sirahLeftWhere(now) }],
          enrolmentState: "PENDING",
          paymentState: {
            in: ["UNPAID", "PROCESSING", "AWAITING_REVIEW", "FAILED", "REJECTED"],
          },
        },
      }),
      prisma.sirahOrder.count({
        where: { ...scope, ...sirahNeedsAttentionWhere(now) },
      }),
      prisma.sirahOrder.count({ where: { ...paidActive, groupAddedAt: { not: null } } }),
      prisma.sirahOrder.count({ where: { ...paidActive, groupAddedAt: null } }),
      prisma.sirahOrder.count({
        where: { course: { slug: SIRAH_SLUG }, ...EXCLUDED_ORDERS },
      }),
      prisma.sirahOrder.count({
        where: { course: { slug: SIRAH_SLUG }, ...ARCHIVED_ORDERS },
      }),
      prisma.sirahOrder.count({ where: active }),
      // Active full-scholarship students: never part of paid or pending.
      prisma.sirahOrder.count({ where: { ...active, ...FULL_SCHOLARSHIP_ORDERS } }),
      prisma.sirahOrder.count({ where: month.pending }),
      prisma.sirahOrder.count({ where: sirahMonthOwingWhere(monthStart, partner, now, owedIds, planPaidIds) }),
      prisma.sirahOrder.count({
        where: { ...sirahMonthOwingWhere(monthStart, partner, now, owedIds, planPaidIds), AND: [sirahActiveGraceWhere(now)] },
      }),
      prisma.sirahOrder.count({ where: { ...scope, ...SIRAH_RECEIPTS_TO_APPROVE } }),
    ]);
  const orders = found.map((order) => ({ ...order, owedMonth: owed.get(order.id) ?? null, planPaidTo: paidTo.get(order.id) ?? null }));
  // One read of every order, each in one group, so the figures always add up.
  const standings = await Promise.all(orders.map((order) => sirahStanding(order, monthStart, now)));
  const inGroup = (group: SirahStanding) => orders.filter((_, i) => standings[i] === group);
  const chase = orders.filter((order, i) => toChase(order, standings[i]));
  const standing = (group: SirahStanding) => inGroup(group).length;
  const accessPaid = standing("PAID"), accessScholarships = standing("SCHOLARSHIP");
  const accessPayLater = standing("PAY_LATER"), accessDue = standing("DUE");
  const activePaying = activeCount - scholarships;
  const paidThisMonth = activePaying - activeOwing;
  return {
    total: orders.length, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    active: activeCount, activePaying, paidThisMonth, pendingThisMonth, pendingGraceThisMonth, scholarships,
    withAccess: accessPaid + accessScholarships + accessPayLater + accessDue,
    accessPaid, accessScholarships, accessPayLater, accessDue,
    owesNoAccess: standing("PENDING"), owesNoAccessSplit: sirahPayerSplit(inGroup("PENDING")),
    toCheck: standing("CHECK"),
    left: standing("LEFT"), leftBreakdown: sirahLeftBreakdown(inGroup("LEFT")),
    toChase: chase.length, toChaseSplit: sirahPayerSplit(chase), receiptsToApprove,
  };
}
