import { isManualMonthlyMethod, MANUAL_MONTHLY_METHODS } from "./standard-monthly";

export const PLAN_ACTIVATION_ACTION = "MONTHLY_PLAN_ACCESS_APPROVED";
export const PERIOD_CORRECTED_ACTION = "LEDGER_PAYMENT_PERIOD_CORRECTED";
export const planReferenceAuditId = (eventId: string) => `plan:${eventId}`;

const MANUAL_METHODS: string[] = [...MANUAL_MONTHLY_METHODS];
const REFUNDED_STATES = ["REFUNDED", "REFUND_PENDING"];

/** A manual monthly student whose first payment was verified as a receipt or
 * added by staff ("add paid registration"), rather than approved from the plan.
 * With a ledger plan, later payments are ledger periods and paidCount stays put.
 * Staff also add students who paid in cash, or by card outside a subscription:
 * no provider charges them, so their months are staff-recorded just the same. */
export function isPaidManualMonthly(order: { plan: string; method: string | null; providerSubscriptionId: string | null; paidCount: number; cancelledAt: Date | null; paymentState: string }) {
  return order.plan === "MONTHLY" && (MANUAL_METHODS.includes(order.method || "") || !order.providerSubscriptionId) &&
    order.paidCount > 0 && !order.cancelledAt && !REFUNDED_STATES.includes(order.paymentState);
}

/** A student on a staff payment plan who pays each month by receipt: a manual
 * method, and already let in (a verified first payment, or approved from the
 * plan itself). Their receipt is for a plan month, not for the order. */
export function paysPlanByReceipt(
  order: { plan: string; method: string | null; paidCount: number; enrolmentState: string; cancelledAt: Date | null; paymentState: string },
  hasPaymentPlan: boolean,
) {
  return hasPaymentPlan && order.plan === "MONTHLY" && isManualMonthlyMethod(order.method) && !order.cancelledAt &&
    !REFUNDED_STATES.includes(order.paymentState) &&
    (order.enrolmentState === "ACTIVE" || (order.enrolmentState === "PENDING" && order.paidCount > 0));
}

/** The same rule as a query, limited to orders that have a ledger plan. */
export const PAID_MANUAL_MONTHLY_WITH_PLAN = {
  paymentPlan: { isNot: null },
  plan: "MONTHLY",
  OR: [{ method: { in: MANUAL_METHODS } }, { providerSubscriptionId: null }],
  paidCount: { gt: 0 },
  cancelledAt: null,
  paymentState: { notIn: REFUNDED_STATES },
};

/** Approved from a ledger plan they are still on: their periods decide access,
 * so the maintenance sweep leaves them alone. Once moved off the plan
 * (services/sirah-standard-plan-migration.service.ts) they follow the cohort
 * cycle like everyone else, approval audit or not. */
export const PLAN_ACTIVATED_ON_PLAN = {
  audits: { some: { action: PLAN_ACTIVATION_ACTION } },
  paymentPlan: { isNot: null },
};
