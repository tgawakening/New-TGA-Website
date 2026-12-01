import "server-only";
import type { SirahOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { paymentPlanPeriods } from "@/lib/sirah/payment-plan";
import { PLAN_ACTIVATION_ACTION } from "@/lib/sirah/plan-activation";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { canAccessSirah } from "./sirah-confirmation.service";

/** An approved plan stays accessible through the next due date, then requires payment. */
export async function canAccessSirahWithPlan(order: SirahOrder, now = new Date()) {
  if (canAccessSirah(order, now)) return true;
  if (order.paidCount || order.paymentState !== "PAID" || order.enrolmentState !== "ACTIVE" || order.cancelledAt || order.archivedAt ||
      (order.programmeEnd && order.programmeEnd <= now) || (order.accessEndsAt && order.accessEndsAt <= now)) return false;
  const approval = await prisma.sirahAudit.findFirst({ where: { orderId: order.id, action: PLAN_ACTIVATION_ACTION }, select: { detail: true } });
  const detail = approval?.detail;
  if (!detail || typeof detail !== "object" || Array.isArray(detail) || typeof detail.paymentId !== "string" ||
      typeof detail.periodId !== "string" || typeof detail.amountMinor !== "number" || detail.currency !== order.currency ||
      (detail.method !== "JAZZCASH" && detail.method !== "BANK_TRANSFER") || detail.fundsConfirmed !== true) return false;
  const evidence = await prisma.sirahLedgerPayment.findUnique({ where: { id: detail.paymentId } });
  if (!evidence || evidence.orderId !== order.id || evidence.periodId !== detail.periodId || evidence.currency !== order.currency ||
      evidence.amountMinor !== detail.amountMinor || evidence.method !== (detail.method === "BANK_TRANSFER" ? "BANK" : detail.method)) return false;
  const plan = await prisma.sirahPaymentPlan.findUnique({ where: { orderId: order.id }, include: { periods: { include: { payments: true } } } });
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
  return validPaidPeriod(current) || Boolean(current && current.amountMinor > 0 && current.status === "DUE" && validPaidPeriod(previous));
}
