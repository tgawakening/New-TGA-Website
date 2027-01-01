import "server-only";
import type { Prisma, SirahOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_SIRAH_CYCLE, withinCycleGrace } from "@/lib/sirah/billing-cycle";
import { periodStatus } from "@/lib/sirah/payment-plan-dates";
import { paymentPlanPeriods } from "@/lib/sirah/payment-plan";
import { isPaidManualMonthly, PERIOD_CORRECTED_ACTION, PLAN_ACTIVATION_ACTION } from "@/lib/sirah/plan-activation";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { sirahBillingCycle } from "./sirah-billing-cycle.service";
import { canAccessSirah } from "./sirah-confirmation.service";
import { isManualMonthlyMethod } from "@/lib/sirah/standard-monthly";

/** What the access and standing rules read. The shared client, unless a caller
 * needs their answer inside a transaction or for a change not yet written
 * (services/sirah-plan-reanchor.service.ts). */
export type SirahReadDb = Pick<Prisma.TransactionClient, "sirahOrder" | "sirahPaymentPlan" | "sirahAudit" | "sirahLedgerPayment" | "sirahCohort">;

/** Whether staff approved this student from a paid period of the plan, and that
 * payment is still on record (moving it between periods keeps the approval). */
async function approvedFromPlan(order: SirahOrder, now: Date, db: SirahReadDb) {
  // A later month's receipt, under review or turned down, leaves the approval standing.
  if (order.paidCount || !["PAID", "AWAITING_REVIEW", "REJECTED"].includes(order.paymentState) || (order.accessEndsAt && order.accessEndsAt <= now)) return false;
  const approval = await db.sirahAudit.findFirst({ where: { orderId: order.id, action: PLAN_ACTIVATION_ACTION }, select: { detail: true } });
  const detail = approval?.detail;
  if (!detail || typeof detail !== "object" || Array.isArray(detail) || typeof detail.paymentId !== "string" ||
      typeof detail.periodId !== "string" || typeof detail.amountMinor !== "number" || detail.currency !== order.currency ||
      typeof detail.method !== "string" || !isManualMonthlyMethod(detail.method) || detail.fundsConfirmed !== true) return false;
  const evidence = await db.sirahLedgerPayment.findUnique({ where: { id: detail.paymentId } });
  if (!evidence || evidence.orderId !== order.id || evidence.currency !== order.currency ||
      evidence.amountMinor !== detail.amountMinor || evidence.method !== (detail.method === "BANK_TRANSFER" ? "BANK" : detail.method)) return false;
  if (evidence.periodId === detail.periodId) return true;
  // The payment sits in another period: only audited corrections may explain it.
  const corrections = await db.sirahAudit.findMany({ where: { orderId: order.id, action: PERIOD_CORRECTED_ACTION }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { detail: true } });
  const reachable = new Set<string>([detail.periodId]);
  for (let pass = 0; pass < corrections.length; pass++) {
    for (const { detail: item } of corrections) {
      if (item && typeof item === "object" && !Array.isArray(item) && item.paymentId === evidence.id && typeof item.fromPeriodId === "string" && reachable.has(item.fromPeriodId) && typeof item.toPeriodId === "string") reachable.add(item.toPeriodId);
    }
  }
  return Boolean(evidence.periodId && reachable.has(evidence.periodId));
}

/**
 * Every monthly-plan student, however they were enrolled, keeps access while
 * the current period is paid, or while the previous one is and the cohort's
 * grace day has not passed. Only ever adds to the registration's own access.
 */
export async function canAccessSirahWithPlan(order: SirahOrder, now = new Date(), db: SirahReadDb = prisma) {
  if (canAccessSirah(order, now)) return true;
  if (order.enrolmentState !== "ACTIVE" || order.cancelledAt || order.archivedAt || (order.programmeEnd && order.programmeEnd <= now)) return false;
  if (!isPaidManualMonthly(order) && !(await approvedFromPlan(order, now, db))) return false;
  const plan = await db.sirahPaymentPlan.findUnique({ where: { orderId: order.id }, include: { periods: { include: { payments: true } } } });
  if (!plan) return false;
  const snapshotAt = new Date(Math.max(now.getTime(), plan.firstDueAt.getTime() + 12 * 60 * 60 * 1000));
  const periods = paymentPlanPeriods(plan, plan.periods, snapshotAt);
  const current = periods.at(-1);
  const previous = periods.at(-2);
  const validPaidPeriod = (period: (typeof periods)[number] | undefined) => {
    const stored = plan.periods.find((item) => item.id === period?.id);
    return Boolean(period && period.amountMinor > 0 && period.status === "PAID" && stored &&
      stored.payments.every((payment) => payment.orderId === order.id && payment.currency === order.currency && payment.amountMinor > 0 && payment.receivedAt.toISOString().slice(0, 10) <= pakistanCalendarDate(now)));
  };
  // A paid current period is enough on its own: nothing below may take it away.
  if (validPaidPeriod(current)) return true;
  if (!current || current.amountMinor <= 0 || !validPaidPeriod(previous)) return false;
  // A misconfigured cohort row must not lock students out.
  const cycle = await sirahBillingCycle(db).catch(() => DEFAULT_SIRAH_CYCLE);
  // A plan whose own date is later than the grace day was already open until
  // that date; the cohort cycle must not shorten it.
  return withinCycleGrace(now, cycle) || periodStatus(current.plannedDueAt, current.amountMinor, current.paidMinor, now) !== "OVERDUE";
}
