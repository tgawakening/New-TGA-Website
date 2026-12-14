import { ARCHIVED_ORDERS, EXCLUDED_ORDERS, INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { FULL_SCHOLARSHIP_ORDERS } from "@/lib/sirah/scholarship-application";
import { partnerOrderWhere } from "@/lib/sirah/partners";
import { auditSirah, SirahError } from "./sirah-registration.service";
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

/**
 * The two sets behind the Overview revenue card. `pending` is exactly
 * "<month> pending": active paying students (full scholarships excluded)
 * whose next billing date is on or before the month's billing day, so they
 * still owe this month. paymentState is not required, as some paying students
 * carry a stale UNPAID flag. `paid` is the monthly payers whose next billing
 * date is past `monthStart` (this billing month's billing day, 00:00 Pakistan
 * time); it needs a payment on record, since its fee is booked as this month's
 * revenue. The "<month> paid" card is wider (every active payer who does not
 * owe, annual payers included): see sirahOverviewCounts.
 */
export function sirahBillingMonthSets(monthStart: Date, partner = "all") {
  const activePaying = { ...sirahActiveStudents, ...partnerOrderWhere(partner), NOT: FULL_SCHOLARSHIP_ORDERS };
  return {
    paid: { ...activePaying, paidCount: { gt: 0 }, nextBillingAt: { not: null, gt: monthStart } },
    pending: { ...activePaying, nextBillingAt: { not: null, lte: monthStart } },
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
 * The funnel reconciles by construction:
 *   active = activePaying + scholarships
 *   activePaying = paidThisMonth + pendingThisMonth
 * Every active student is either a full scholarship or paying; every active
 * payer either still owes this month (pending) or does not (paid).
 */
export async function sirahOverviewCounts(monthStart?: Date, partner = "direct") {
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
    activeCount, scholarships, pendingThisMonth,
  ] =
    await Promise.all([
      prisma.sirahOrder.count({ where: scope }),
      prisma.sirahOrder.count({ where: { ...scope, paymentState: "PAID" } }),
      prisma.sirahOrder.count({
        where: {
          ...scope,
          NOT: FULL_SCHOLARSHIP_ORDERS,
          enrolmentState: "PENDING",
          paymentState: {
            in: ["UNPAID", "PROCESSING", "AWAITING_REVIEW", "FAILED", "REJECTED"],
          },
        },
      }),
      prisma.sirahOrder.count({
        where: { ...scope, paymentState: { in: ["AWAITING_REVIEW", "PROCESSING", "FAILED"] } },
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
    ]);
  const activePaying = activeCount - scholarships;
  const paidThisMonth = activePaying - pendingThisMonth;
  return {
    total, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    active: activeCount, activePaying, paidThisMonth, pendingThisMonth, scholarships,
  };
}
