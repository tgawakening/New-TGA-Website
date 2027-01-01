import "server-only";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { currentCycle, displayedDueDate, planReceiptHorizon, type CurrentCycle } from "@/lib/sirah/current-cycle";
import { sirahIsFullScholarship } from "@/lib/sirah/fee-status";
import { isPaidManualMonthly, paysPlanByReceipt } from "@/lib/sirah/plan-activation";
import { sirahSchemaAvailable } from "@/lib/sirah/readiness";
import { readFlatAgreedFacts } from "@/services/sirah-bespoke-signals.service";
import { currentSirahBillingMonth } from "@/services/sirah-cohort.service";
import { sirahOwedMonths } from "@/services/sirah-paid-through.service";
import { planSnapshot } from "@/services/sirah-payment-plan.service";

/* "Pay this month": the cycle each of a student's monthly orders owes now,
 * decided on the server from stored state (lib/sirah/current-cycle.ts). Shared
 * by My account (app/dashboard/page.tsx) and Today (lib/today/student.ts).
 * Read only: the payment endpoints keep their own checks; this only picks the
 * screen. */

/** The order fields the cycle needs. */
export const CYCLE_ORDER_SELECT = {
  id: true,
  plan: true,
  method: true,
  currency: true,
  amountMinor: true,
  paymentState: true,
  enrolmentState: true,
  paidCount: true,
  cancelledAt: true,
  nextBillingAt: true,
  accessEndsAt: true,
  cycleBillingDay: true,
  cycleGraceDay: true,
  cycleFirstDueAt: true,
  providerSubscriptionId: true,
  paymentPlan: { select: { id: true } },
  programmeEnd: true,
  pricingVersion: true,
  refundedMinor: true,
  // Only whether it is set (hasTerms); never sent to the page.
  terms: true,
} as const;

export type CycleOrder = {
  id: string;
  plan: string;
  method: string | null;
  currency: string;
  amountMinor: number;
  paymentState: string;
  enrolmentState: string;
  paidCount: number;
  cancelledAt: Date | null;
  nextBillingAt: Date | null;
  accessEndsAt: Date | null;
  cycleBillingDay: number | null;
  cycleGraceDay: number | null;
  cycleFirstDueAt: Date | null;
  providerSubscriptionId: string | null;
  paymentPlan: { id: string } | null;
  programmeEnd: Date | null;
  pricingVersion: string;
  refundedMinor: number;
  /** SirahOrder.terms: null when no payment terms are locked. */
  terms: unknown;
};

/** The current cycle of each order (non-archived orders only), in order. */
export async function cyclesForOrders(orders: CycleOrder[], userId: string, now: Date): Promise<CurrentCycle[]> {
  const cycles: CurrentCycle[] = [];
  if (!orders.length) return cycles;
  const { start } = await currentSirahBillingMonth(now);
  const owed = await sirahOwedMonths({ id: { in: orders.map((order) => order.id) } }, start, now);
  for (const order of orders) {
    // A free place has no month to pay, whatever an earlier paying plan left on it.
    if (sirahIsFullScholarship(order)) continue;
    const cancelled = !!order.cancelledAt;
    const onLedger = !!order.paymentPlan && (isPaidManualMonthly(order) || paysPlanByReceipt(order, true));
    const ledger = onLedger ? (await planSnapshot(prisma, order.id, planReceiptHorizon(now)).catch(() => null))?.periods ?? null : null;
    // A ledger plan that cannot be read shows nothing rather than a wrong "Paid".
    if (onLedger && !ledger) continue;
    const cycle = { cycleBillingDay: order.cycleBillingDay, cycleGraceDay: order.cycleGraceDay, cycleFirstDueAt: order.cycleFirstDueAt };
    const result = currentCycle(
      {
        id: order.id,
        plan: order.plan,
        method: order.method,
        paymentState: order.paymentState,
        enrolmentState: order.enrolmentState,
        paidCount: order.paidCount,
        cancelled,
        hasBillingProfile: !!order.providerSubscriptionId,
        hasTerms: order.terms !== null,
        amountMinor: order.amountMinor,
        currency: order.currency,
        nextDueAt: displayedDueDate({ plan: order.plan, paymentState: order.paymentState, paidCount: order.paidCount, cancelled, nextBillingAt: order.nextBillingAt, cycle }),
        accessEndsAt: order.accessEndsAt,
        owedSince: owed.has(order.id) ? start : null,
        cycle,
        ledger,
        early: {
          hasPaymentPlan: !!order.paymentPlan,
          refundedMinor: order.refundedMinor,
          archived: false, // archived orders are never passed in
          // Only a flat agreed amount is offered early payment; staff-managed
          // arrangements are not (lib/sirah/standard-monthly.ts).
          ...(await readFlatAgreedFacts(prisma, { id: order.id, userId, pricingVersion: order.pricingVersion })),
          nextBillingAt: order.nextBillingAt,
          programmeEnd: order.programmeEnd,
        },
      },
      now,
    );
    if (result) cycles.push(result);
  }
  return cycles;
}

/** The student's own Sīrah orders' current cycles (Today reads this). */
export async function studentCurrentCycles(userId: string, now: Date): Promise<CurrentCycle[]> {
  if (!(await sirahSchemaAvailable())) return [];
  const orders = await prisma.sirahOrder.findMany({
    where: { userId, course: { slug: SIRAH_SLUG }, archivedAt: null },
    select: CYCLE_ORDER_SELECT,
    orderBy: { createdAt: "desc" },
  });
  return cyclesForOrders(orders, userId, now);
}
