import { ARCHIVED_ORDERS, EXCLUDED_ORDERS, INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { FULL_SCHOLARSHIP_ORDERS } from "@/lib/sirah/scholarship-application";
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

/**
 * The two sets behind "<month> pending" (and the Overview fee-month revenue
 * card, so they always agree). Active paying students on a monthly schedule;
 * paymentState is not required, as some paying students carry a stale UNPAID
 * flag. Full-scholarship students owe nothing and are never in either set. `monthStart` is this billing month's billing day
 * (00:00 Pakistan time): a next billing date past it means the month is paid.
 */
export function sirahBillingMonthSets(monthStart: Date) {
  const payingMonthly = {
    course: { slug: SIRAH_SLUG },
    ...INCLUDED_ORDERS,
    enrolmentState: { in: ["ACTIVE", "COMPLETED"] },
    cancelledAt: null,
    paidCount: { gt: 0 },
    NOT: FULL_SCHOLARSHIP_ORDERS,
  };
  return {
    paid: { ...payingMonthly, nextBillingAt: { not: null, gt: monthStart } },
    pending: { ...payingMonthly, nextBillingAt: { not: null, lte: monthStart } },
  };
}

/** Overview counts over all Sīrah registrations (same scope as Students).
 * `monthStart`: the billing month's start; defaults to the current one. */
export async function sirahOverviewCounts(monthStart?: Date) {
  monthStart ??= (await currentSirahBillingMonth()).start;
  // Records a super admin excluded as test / junk do not count.
  const scope = { course: { slug: SIRAH_SLUG }, ...INCLUDED_ORDERS };
  const paidActive = {
    ...scope,
    paymentState: "PAID",
    enrolmentState: { in: ["ACTIVE", "COMPLETED"] },
  };
  const month = sirahBillingMonthSets(monthStart);
  const [
    total, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    paidThisMonth, pendingThisMonth, scholarships,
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
      prisma.sirahOrder.count({ where: month.paid }),
      prisma.sirahOrder.count({ where: month.pending }),
      // Active full-scholarship students: a separate figure, never part of
      // the paying or pending numbers.
      prisma.sirahOrder.count({
        where: {
          ...scope,
          ...FULL_SCHOLARSHIP_ORDERS,
          enrolmentState: { in: ["ACTIVE", "COMPLETED"] },
          cancelledAt: null,
        },
      }),
    ]);
  return {
    total, paid, pending, needsReview, groupAdded, groupNotAdded, excluded, archived,
    paidThisMonth, pendingThisMonth, scholarships,
  };
}
