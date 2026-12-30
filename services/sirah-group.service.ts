import { ARCHIVED_ORDERS, EXCLUDED_ORDERS, INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import "server-only";
import type { SirahOrder } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { FULL_SCHOLARSHIP_ORDERS } from "@/lib/sirah/scholarship-application";
import { partnerOrderWhere } from "@/lib/sirah/partners";
import { sirahActiveGraceWhere, sirahGraceAccessActive, sirahIsFullScholarship } from "@/lib/sirah/fee-status";
import { SIRAH_RECEIPTS_TO_APPROVE, SIRAH_UNSETTLED_PAYMENT_STATES, sirahMonthOwingWhere, sirahOwesMonth, sirahPayerSplit, sirahToChaseWhere } from "@/lib/sirah/month-owing";
import { sirahClosedBreakdown, sirahClosedBucket, sirahIsClosed, sirahLeftWhere, sirahNeedsAttentionWhere } from "@/lib/sirah/left-students";
import { auditSirah, SirahError } from "./sirah-registration.service";
import { canAccessSirahWithPlan } from "./sirah-plan-access.service";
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
  /** Closed, by the recorded reason (sirahClosedBucket): they stopped, or
   * their card payment kept failing. Paid time may remain. */
  | "LEFT" | "CANCELLED"
  /** Not cancelled, and cannot open the course. */
  | "LOCKED_OUT";

/**
 * The standing of one order at `now`. Access is canAccessSirahWithPlan, the
 * classroom's own rule, asked for PENDING enrolments too: the renewal sweep
 * moves a student who owes to PENDING, and a "pay later" grant lets them back
 * in without changing that. Display only: access itself never reads this.
 */
export async function sirahStanding(order: SirahOrder, monthStart: Date, now: Date): Promise<SirahStanding> {
  if (sirahIsClosed(order)) return sirahClosedBucket(order);
  if (!(await canAccessSirahWithPlan(order, now))) return "LOCKED_OUT";
  if (sirahIsFullScholarship(order)) return "SCHOLARSHIP";
  const everPaid = order.paidCount > 0 || order.paymentState === "PAID";
  if (order.enrolmentState !== "PENDING" && everPaid && !sirahOwesMonth(order, monthStart, now)) return "PAID";
  return sirahGraceAccessActive(order, now) ? "PAY_LATER" : "DUE";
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
 * see sirahOverviewCounts.
 */
export function sirahBillingMonthSets(monthStart: Date, partner = "all") {
  const activePaying = { ...sirahActiveStudents, ...partnerOrderWhere(partner), NOT: FULL_SCHOLARSHIP_ORDERS };
  return {
    paid: {
      ...activePaying,
      paidCount: { gt: 0 },
      nextBillingAt: { not: null, gt: monthStart },
      paymentState: { notIn: [...SIRAH_UNSETTLED_PAYMENT_STATES] },
    },
    pending: {
      ...activePaying,
      OR: [
        { nextBillingAt: { not: null, lte: monthStart } },
        { paymentState: { in: [...SIRAH_UNSETTLED_PAYMENT_STATES] } },
      ],
    },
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
 *   total = withAccess + lockedOut + left + cancelled.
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
 * `toChase` = sirahToChaseWhere, the MONTH_TO_CHASE list; `toChaseSplit` and
 *   `lockedOutSplit` say who collects (sirahPayerSplit).
 * `left` / `cancelled` = every closed student, by the recorded reason:
 *   exactly the Students list filtered to LEFT / CARD_CANCELLED.
 *   `closedBreakdown` splits the two by reason and sums to both together.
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
  const month = sirahBillingMonthSets(monthStart, partner);
  const [
    orders, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    activeCount, scholarships, activeOwing, pendingThisMonth, pendingGraceThisMonth,
    receiptsToApprove, chase,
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
      prisma.sirahOrder.count({ where: sirahMonthOwingWhere(monthStart, partner, now) }),
      prisma.sirahOrder.count({
        where: { ...sirahMonthOwingWhere(monthStart, partner, now), AND: [sirahActiveGraceWhere(now)] },
      }),
      prisma.sirahOrder.count({ where: { ...scope, ...SIRAH_RECEIPTS_TO_APPROVE } }),
      prisma.sirahOrder.findMany({
        where: sirahToChaseWhere(monthStart, partner, now),
        select: { method: true, providerSubscriptionId: true, cancelledAt: true, enrolmentState: true, paidCount: true },
      }),
    ]);
  // One read of every order, each in one group, so the figures always add up.
  const standings = await Promise.all(orders.map((order) => sirahStanding(order, monthStart, now)));
  const inGroup = (...groups: SirahStanding[]) => orders.filter((_, i) => groups.includes(standings[i]));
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
    lockedOut: standing("LOCKED_OUT"), lockedOutSplit: sirahPayerSplit(inGroup("LOCKED_OUT")),
    left: standing("LEFT"), cancelled: standing("CANCELLED"),
    closedBreakdown: sirahClosedBreakdown(inGroup("LEFT", "CANCELLED")),
    toChase: chase.length, toChaseSplit: sirahPayerSplit(chase), receiptsToApprove,
  };
}
