import { ARCHIVED_ORDERS, EXCLUDED_ORDERS, INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { FULL_SCHOLARSHIP_ORDERS } from "@/lib/sirah/scholarship-application";
import { partnerOrderWhere } from "@/lib/sirah/partners";
import { sirahActiveGraceWhere } from "@/lib/sirah/fee-status";
import { sirahLeftBreakdown, sirahLeftWhere, sirahNeedsAttentionWhere } from "@/lib/sirah/left-students";
import { auditSirah, SirahError } from "./sirah-registration.service";
import { canAccessSirah } from "./sirah-confirmation.service";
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

/** The order fields canAccessSirah reads. */
const sirahAccessSelect = {
  enrolmentState: true,
  paidCount: true,
  programmeStart: true,
  programmeEnd: true,
  accessEndsAt: true,
  pricingVersion: true,
  plan: true,
  method: true,
  graceAccessUntil: true,
  cycleBillingDay: true,
  cycleGraceDay: true,
  cycleFirstDueAt: true,
} as const;

/**
 * How many of `where` can open the course at `now`, by canAccessSirah: the
 * same rule the classroom uses (paid up, full scholarship, or an open staff
 * "pay later" grant). A student whose month has lapsed is not counted even
 * while their enrolment is still ACTIVE. canAccessSirah only ever admits an
 * ACTIVE or COMPLETED enrolment, so the candidates are narrowed to those in
 * the database first. Display only: access itself never reads this.
 */
export async function sirahCountWithAccess(where: object, now = new Date()) {
  const rows = await prisma.sirahOrder.findMany({
    where: { AND: [where, { enrolmentState: { in: ["ACTIVE", "COMPLETED"] } }] },
    select: sirahAccessSelect,
  });
  return rows.filter((order) => canAccessSirah(order, now)).length;
}

/**
 * A payment that has not gone through: a failed (Stripe dunning) or
 * processing charge, or a receipt awaiting review. The student has not paid
 * the month, whatever their next billing date says: a failed Stripe renewal
 * moves nextBillingAt forward while it retries. Grace is access, not
 * payment, and does not change this.
 */
export const SIRAH_UNSETTLED_PAYMENT_STATES = ["AWAITING_REVIEW", "PROCESSING", "FAILED"] as const;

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
 * the "<month> pending" card (lapsed access included, sirahMonthOwingWhere):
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
 * Every paying student who owes the billing month, whether or not their
 * course access has lapsed: the Overview "<month> pending" card. The same
 * month-aware rule as the "<Month> pending" pill in the Students list
 * (lib/sirah/fee-status.ts): a next billing date on or before the month's
 * billing day. Full scholarships, cancelled, excluded and archived orders
 * are left out. Enrolment is ACTIVE or COMPLETED, or PENDING with a payment
 * on record: the renewal sweep moves an unpaid student's enrolment back to
 * PENDING once the grace day passes (access paused), and they still owe.
 * A registration that never paid and never had access is not a student.
 * Also owing: any such student whose payment is failed, processing or under
 * review, whatever their next billing date (they show in "Needs attention"
 * too). Display only: billing, revenue and access never read this.
 */
export function sirahMonthOwingWhere(monthStart: Date, partner = "all") {
  return {
    course: { slug: SIRAH_SLUG },
    ...INCLUDED_ORDERS,
    ...partnerOrderWhere(partner),
    cancelledAt: null,
    NOT: FULL_SCHOLARSHIP_ORDERS,
    OR: [
      // Owing by date.
      {
        nextBillingAt: { not: null, lte: monthStart },
        OR: [
          { enrolmentState: { in: ["ACTIVE", "COMPLETED"] } },
          { enrolmentState: "PENDING", paidCount: { gt: 0 } },
        ],
      },
      // Unsettled payment: a failed Stripe renewal can leave nextBillingAt in
      // the future while it retries, and a receipt under review has not paid.
      {
        paymentState: { in: [...SIRAH_UNSETTLED_PAYMENT_STATES] },
        OR: [
          { enrolmentState: { in: ["ACTIVE", "COMPLETED"] } },
          { enrolmentState: "PENDING", paidCount: { gt: 0 } },
        ],
      },
    ],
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
 * `withAccess` = students who can open the course right now, by
 *   canAccessSirah (sirahCountWithAccess): paid up, full scholarship, or an
 *   open "pay later" grant. The Overview "Active students" card. Lapsed
 *   students whose enrolment is still ACTIVE are not in it.
 * `active` = enrolment ACTIVE or COMPLETED (wider than withAccess; it keeps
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
 *   The month figures need no such rule: they require cancelledAt null.
 * `needsReview` = sirahNeedsAttentionWhere, as the "Needs attention" list.
 * `left` = students who have left (sirahLeftWhere) in the same scope as
 *   `total`: exactly the Students list filtered to Left. `leftBreakdown`
 *   splits them by type and always sums to `left`.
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
    total, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    activeCount, scholarships, activeOwing, pendingThisMonth, pendingGraceThisMonth, withAccess, leftOrders,
  ] =
    await Promise.all([
      prisma.sirahOrder.count({ where: scope }),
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
      prisma.sirahOrder.count({ where: sirahMonthOwingWhere(monthStart, partner) }),
      prisma.sirahOrder.count({
        where: { ...sirahMonthOwingWhere(monthStart, partner), AND: [sirahActiveGraceWhere(now)] },
      }),
      sirahCountWithAccess(active, now),
      prisma.sirahOrder.findMany({
        where: { ...scope, ...sirahLeftWhere(now) },
        select: { leftType: true, method: true, paymentState: true },
      }),
    ]);
  const activePaying = activeCount - scholarships;
  const paidThisMonth = activePaying - activeOwing;
  return {
    total, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    active: activeCount, activePaying, paidThisMonth, pendingThisMonth, pendingGraceThisMonth, scholarships,
    withAccess, left: leftOrders.length, leftBreakdown: sirahLeftBreakdown(leftOrders),
  };
}
