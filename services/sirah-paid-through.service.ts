import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { billingMonthKey, billingMonthWindow, billingMonthWindowOf, feeMonthWindow } from "@/lib/sirah/billing-cycle";
import { planNextUnpaidMonth, sirahBehind, sirahPaidForMonth, sirahPaidThrough } from "@/lib/sirah/paid-through";
import { paymentPlanPeriods } from "@/lib/sirah/payment-plan";
import { publicSirahCohort } from "./sirah-cohort.service";
import type { SirahReadDb } from "./sirah-plan-access.service";

/**
 * The students who have paid for some months but not the billing month that
 * starts at `monthStart`, by the paid-through rule (lib/sirah/paid-through.ts):
 * order id to that month's name ("December"). Everything that shows or counts
 * who owes a month reads this, so the badge, the Overview, the filters and the
 * register sheet agree. Read only.
 */
export async function sirahOwedMonths(where: Prisma.SirahOrderWhereInput, monthStart: Date, now: Date, db: SirahReadDb = prisma): Promise<Map<string, string>> {
  const cohort = await publicSirahCohort(db);
  const cycle = { billingDay: cohort.billingDay, graceDay: cohort.graceDay };
  const orders = await db.sirahOrder.findMany({
    where: { AND: [where, { plan: "MONTHLY", providerSubscriptionId: null, cancelledAt: null, enrolmentState: { in: ["ACTIVE", "PENDING"] } }] },
    select: {
      id: true, plan: true, paidCount: true, paymentState: true, enrolmentState: true, pricingVersion: true, amountMinor: true,
      providerSubscriptionId: true, cancelledAt: true, programmeStart: true, cycleBillingDay: true, cycleGraceDay: true, cycleFirstDueAt: true,
      events: { where: { kind: { in: ["FIRST", "RENEWAL"] } }, select: { kind: true, createdAt: true } },
    },
  });
  if (!orders.length) return new Map();
  const plans = new Map((await db.sirahPaymentPlan.findMany({
    where: { orderId: { in: orders.map((order) => order.id) } },
    include: { periods: { include: { payments: { select: { amountMinor: true } } } } },
  })).map((plan) => [plan.orderId, plan]));
  const month = billingMonthKey(monthStart, cycle), { monthName } = billingMonthWindow(monthStart, cycle);
  const owed = new Map<string, string>();
  for (const order of orders) {
    const plan = plans.get(order.id);
    const received = order.events.filter((event) => ["FIRST", "RENEWAL"].includes(event.kind)).map((event) => event.createdAt.getTime());
    const paid = sirahPaidThrough(order, {
      firstPaidAt: received.length ? new Date(Math.min(...received)) : null,
      ledgerMonths: plan
        ? paymentPlanPeriods(plan, plan.periods, now, cycle).filter((period) => period.status === "PAID" && period.paidMinor > 0).map((period) => period.periodMonth)
        : [],
    }, cycle);
    if (sirahBehind(paid, month)) owed.set(order.id, monthName);
  }
  return owed;
}

/**
 * Until when each payment-plan student is paid: order id to the billing day of
 * the next month their plan has to pay. Recording a plan payment leaves the
 * order's nextBillingAt and paymentState as they were, so whatever shows or
 * counts who owes the month reads this beside them. Paid for the month that
 * starts at `monthStart` when the date is after it. Students with no month
 * paid on a plan, stopped or refunded are left out. Read only; access never
 * reads it.
 */
export async function sirahPlanPaidTo(where: Prisma.SirahOrderWhereInput, monthStart: Date, now: Date, db: SirahReadDb = prisma): Promise<Map<string, Date>> {
  const orders = await db.sirahOrder.findMany({
    where: { AND: [where, { cancelledAt: null, enrolmentState: { in: ["ACTIVE", "COMPLETED", "PENDING"] }, paymentState: { notIn: ["REFUNDED", "REFUND_PENDING"] } }] },
    select: { id: true },
  });
  const paidTo = new Map<string, Date>();
  if (!orders.length) return paidTo;
  const plans = await db.sirahPaymentPlan.findMany({
    where: { orderId: { in: orders.map((order) => order.id) } },
    include: { periods: { include: { payments: { select: { amountMinor: true } } } } },
  });
  if (!plans.length) return paidTo;
  const cohort = await publicSirahCohort(db);
  const cycle = { billingDay: cohort.billingDay, graceDay: cohort.graceDay };
  const month = billingMonthKey(monthStart, cycle);
  for (const plan of plans) {
    const paid = paymentPlanPeriods(plan, plan.periods, now, cycle).filter((period) => period.status === "PAID" && period.paidMinor > 0);
    const next = planNextUnpaidMonth(paid.map((period) => period.periodMonth), month);
    if (next) paidTo.set(plan.orderId, billingMonthWindowOf(next, cycle).start);
  }
  return paidTo;
}

/** The ids in `paidTo` (sirahPlanPaidTo) whose plan has the month paid. */
export const sirahPlanPaidIds = (paidTo: Map<string, Date>, monthStart: Date) =>
  [...paidTo].filter(([, until]) => until > monthStart).map(([id]) => id);

type PaidForOrder = Parameters<typeof sirahPaidForMonth>[0] & { id: string; events: { kind: string; createdAt: Date }[] };

/** The fee month a payment link sent at `now` is for (feeMonthWindow), and the
 * ids among `orders` that have already paid it (sirahPaidForMonth), so they are
 * not asked again. `orders` must be loaded with all their payment events. Read only. */
export async function sirahPaymentLinkMonth(orders: PaidForOrder[], now: Date, db: SirahReadDb = prisma) {
  const cohort = await publicSirahCohort(db);
  const cycle = { billingDay: cohort.billingDay, graceDay: cohort.graceDay };
  const { start, monthName } = feeMonthWindow(now, cycle), month = billingMonthKey(start, cycle);
  const plans = new Map((orders.length ? await db.sirahPaymentPlan.findMany({
    where: { orderId: { in: orders.map((order) => order.id) } },
    include: { periods: { include: { payments: { select: { amountMinor: true } } } } },
  }) : []).map((plan) => [plan.orderId, plan]));
  const paidIds = new Set(orders.filter((order) => {
    const plan = plans.get(order.id);
    return sirahPaidForMonth(order, {
      payments: order.events.filter((event) => ["FIRST", "RENEWAL"].includes(event.kind)).map((event) => event.createdAt),
      ledgerMonths: plan
        ? paymentPlanPeriods(plan, plan.periods, now, cycle).filter((period) => period.status === "PAID" && period.paidMinor > 0).map((period) => period.periodMonth)
        : [],
    }, month, cycle);
  }).map((order) => order.id));
  return { monthName, paidIds };
}
