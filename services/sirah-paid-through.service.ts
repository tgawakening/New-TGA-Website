import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { billingMonthKey, billingMonthWindow } from "@/lib/sirah/billing-cycle";
import { sirahBehind, sirahPaidThrough } from "@/lib/sirah/paid-through";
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
