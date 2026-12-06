/* Standard vs bespoke monthly arrangements.
 *
 * A STANDARD monthly student pays the catalogue fee by bank transfer or
 * JazzCash on the normal twelve-month cohort cycle, so they pay through the
 * LMS like a self-registered student (receipt upload, early payment). A
 * BESPOKE arrangement (agreed or reduced fee, scholarship, sponsor, arrears,
 * a changed schedule, an approval from a plan, an agreement or settlement)
 * stays with staff and is never offered the standard in-app payment.
 *
 * Pure: the signals are read by services/sirah-bespoke-signals.service.ts. */

import { priceFor } from "./catalog";

export const MANUAL_MONTHLY_METHODS = ["BANK_TRANSFER", "JAZZCASH"] as const;
/** SirahOrder.pricingVersion written by the admin "Add paid registration" flow. */
export const ADMIN_PAID_PRICING_VERSION = "admin-paid-registration-v1";

/** Arrangements outside the standard fee and schedule, recorded off the order row. */
export type BespokeSignals = {
  /** An agreed fee reduction is in force (AGREED_FEE_REDUCED, not cleared). */
  feeReduced: boolean;
  /** Staff approved access from a monthly plan (MONTHLY_PLAN_ACCESS_APPROVED). */
  planActivated: boolean;
  /** A signed agreement is on file (SirahAgreement). */
  agreement: boolean;
  /** A settlement is pending (SirahSettlement status PENDING). */
  pendingSettlement: boolean;
  /** The order came from, or is linked to, a scholarship application. */
  scholarship: boolean;
  /** The student has an active sponsor (SponsorLink ACTIVE). */
  sponsored: boolean;
};

export const NO_BESPOKE_SIGNALS: BespokeSignals = {
  feeReduced: false,
  planActivated: false,
  agreement: false,
  pendingSettlement: false,
  scholarship: false,
  sponsored: false,
};

/** Why the signals make an arrangement bespoke, or null when none applies. */
export function bespokeSignalReason(signals: BespokeSignals): string | null {
  if (signals.feeReduced) return "agreed fee reduction";
  if (signals.planActivated) return "approved from a monthly plan";
  if (signals.agreement) return "agreement on file";
  if (signals.pendingSettlement) return "pending settlement";
  if (signals.scholarship) return "scholarship";
  if (signals.sponsored) return "active sponsor";
  return null;
}

const isManual = (method: string | null): method is (typeof MANUAL_MONTHLY_METHODS)[number] =>
  (MANUAL_MONTHLY_METHODS as readonly string[]).includes(method || "");

/** The catalogue monthly fee for a bank transfer / JazzCash payer in this
 * country and currency, exactly (priceFor). */
export function isStandardMonthlyFee(order: { countryCode: string; method: string | null; currency: string; amountMinor: number }) {
  if (!isManual(order.method)) return false;
  const price = priceFor(order.countryCode, "MONTHLY", order.method);
  return price.currency === order.currency && price.amountMinor === order.amountMinor;
}

export type StandardMonthlyOrder = {
  plan: string;
  method: string | null;
  providerSubscriptionId: string | null;
  pricingVersion: string;
  countryCode: string;
  currency: string;
  amountMinor: number;
  discount: unknown;
  refundedMinor: number;
  cancelledAt: Date | null;
  archivedAt: Date | null;
  paymentState: string;
  enrolmentState: string;
};
export type StandardMonthlyPlanTerms = {
  monthlyMinor: number;
  arrearsPartMinor: number;
  openingArrearsMinor: number;
  changeAt: Date | null;
  nextMonthlyMinor: number | null;
  nextArrearsMinor: number | null;
};
export type StandardMonthlyInput = {
  order: StandardMonthlyOrder;
  plan: StandardMonthlyPlanTerms;
  /** Every stored period of the plan. */
  periods: { amountMinor: number; arrearsPartMinor: number }[];
  signals: BespokeSignals;
};

export type StandardMonthlyIssue = { kind: "bespoke" | "state"; reason: string };

/** Why a monthly order with a ledger plan is not a standard arrangement in
 * a migratable state, or null when it is. "bespoke": the terms or signals
 * make it staff-managed. "state": standard terms, but not PAID and ACTIVE. */
export function standardMonthlyPlanIssue({ order, plan, periods, signals }: StandardMonthlyInput): StandardMonthlyIssue | null {
  const bespoke = (reason: string) => ({ kind: "bespoke" as const, reason });
  if (order.plan !== "MONTHLY") return bespoke("not a monthly plan");
  if (!isManual(order.method)) return bespoke(`method ${order.method ?? "none"}`);
  if (order.providerSubscriptionId) return bespoke("provider subscription");
  if (order.pricingVersion !== ADMIN_PAID_PRICING_VERSION) return bespoke(`pricing version ${order.pricingVersion}`);
  if (order.discount != null) return bespoke("discount");
  if (!isStandardMonthlyFee(order)) return bespoke("fee differs from the catalogue");
  if (plan.monthlyMinor !== order.amountMinor) return bespoke("plan amount differs from the order");
  if (plan.arrearsPartMinor !== 0 || plan.openingArrearsMinor !== 0) return bespoke("arrears");
  if (plan.changeAt !== null || plan.nextMonthlyMinor !== null || plan.nextArrearsMinor !== null) return bespoke("scheduled plan change");
  if (periods.some((period) => period.amountMinor !== plan.monthlyMinor || period.arrearsPartMinor !== 0)) return bespoke("non-standard period");
  const signal = bespokeSignalReason(signals);
  if (signal) return bespoke(signal);
  if (order.refundedMinor !== 0) return bespoke("refund");
  if (order.cancelledAt || order.archivedAt) return { kind: "state", reason: "cancelled or archived" };
  if (order.paymentState !== "PAID" || order.enrolmentState !== "ACTIVE")
    return { kind: "state", reason: `${order.paymentState} / ${order.enrolmentState}` };
  return null;
}

export function isStandardMonthlyPlan(input: StandardMonthlyInput) {
  return standardMonthlyPlanIssue(input) === null;
}
