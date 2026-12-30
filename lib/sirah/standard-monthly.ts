/* Flat agreed monthly arrangements.
 *
 * A manual monthly student (bank transfer, JazzCash or EasyPaisa) who pays the
 * SAME agreed amount every month, whatever that amount is, pays each month in
 * the LMS (receipt upload, early payment, staff approval) with no ledger plan:
 * the agreed amount is SirahOrder.amountMinor, which the card, approval,
 * confirmation and receipt all use. Anything that changes the amount over time
 * (arrears, a scheduled change) or that someone else funds or settles
 * (scholarship, sponsor, pending settlement) stays with staff.
 *
 * One rule (flatAgreedMonthly) for early payment, the admin "Add paid
 * registration" flow and the migration off the ledger plan. Pure: the signals
 * are read by services/sirah-bespoke-signals.service.ts. */

/** The manual monthly methods: paid by transfer, verified by staff, on the
 * cohort cycle. Not the public registration form's list (EasyPaisa is not
 * offered there). */
export const MANUAL_MONTHLY_METHODS = ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"] as const;
export type ManualMonthlyMethod = (typeof MANUAL_MONTHLY_METHODS)[number];
export const isManualMonthlyMethod = (method: string | null | undefined): method is ManualMonthlyMethod =>
  (MANUAL_MONTHLY_METHODS as readonly string[]).includes(method || "");

/** SirahOrder.pricingVersion written by the admin "Add paid registration" flow. */
export const ADMIN_PAID_PRICING_VERSION = "admin-paid-registration-v1";
/** Written when staff move a full scholarship to paying
 * (services/sirah-conversion.service.ts): an ordinary fee, even though the
 * approved scholarship application stays linked as history. */
export const CONVERTED_PAYING_PRICING_VERSION = "converted-paying-v1";

/** Arrangements that keep a student staff-managed, recorded off the order row. */
export type StaffManagedSignals = {
  /** A settlement is pending (SirahSettlement status PENDING). */
  pendingSettlement: boolean;
  /** The order came from, or is linked to, a scholarship application. */
  scholarship: boolean;
  /** The student has an active sponsor (SponsorLink ACTIVE). */
  sponsored: boolean;
};

export const NO_STAFF_SIGNALS: StaffManagedSignals = { pendingSettlement: false, scholarship: false, sponsored: false };

/** Why the signals keep an order staff-managed, or null when none applies. */
export function staffManagedReason(signals: StaffManagedSignals): string | null {
  if (signals.pendingSettlement) return "pending settlement";
  if (signals.scholarship) return "scholarship";
  if (signals.sponsored) return "active sponsor";
  return null;
}

/** Whether a new monthly registration on this method and amount is a flat
 * agreed arrangement from the start (the admin add flow: no plan). The same
 * method and amount conditions as flatAgreedMonthly. */
export function flatAgreedAtRegistration(input: { plan: string; method: string | null; amountMinor: number }) {
  return input.plan === "MONTHLY" && isManualMonthlyMethod(input.method) && Number.isSafeInteger(input.amountMinor) && input.amountMinor > 0;
}

export type FlatAgreedOrder = {
  plan: string;
  method: string | null;
  providerSubscriptionId: string | null;
  amountMinor: number;
  refundedMinor: number;
  cancelledAt: Date | null;
  archivedAt: Date | null;
  paymentState: string;
  enrolmentState: string;
};
export type FlatAgreedLedgerPlan = {
  monthlyMinor: number;
  arrearsPartMinor: number;
  openingArrearsMinor: number;
  changeAt: Date | null;
  nextMonthlyMinor: number | null;
  nextArrearsMinor: number | null;
  /** Every stored period of the plan. */
  periods: { amountMinor: number; arrearsPartMinor: number }[];
};
export type FlatAgreedInput = {
  order: FlatAgreedOrder;
  /** The order's ledger plan, or null when it has none. */
  ledgerPlan: FlatAgreedLedgerPlan | null;
  /** The order's ledger payments (checked only with a ledger plan). */
  ledger?: { amountMinor: number }[];
  /** The amount of the order's last received payment event, or null. */
  lastPaymentMinor: number | null;
  signals: StaffManagedSignals;
};

export type FlatAgreedResult =
  | { ok: true; agreedMinor: number; source: "plan" | "order" }
  | {
      ok: false;
      /** staff: the arrangement is staff-managed. review: the records disagree
       * and staff must look. state: not PAID and ACTIVE right now. */
      kind: "staff" | "review" | "state";
      reason: string;
    };

/** Whether this monthly order is a flat agreed arrangement the student pays in
 * the LMS, and its agreed amount: the plan's monthly amount when it has a
 * ledger plan (the migration copies it onto the order), else the order's. */
export function flatAgreedMonthly({ order, ledgerPlan, ledger = [], lastPaymentMinor, signals }: FlatAgreedInput): FlatAgreedResult {
  const staff = (reason: string) => ({ ok: false as const, kind: "staff" as const, reason });
  const review = (reason: string) => ({ ok: false as const, kind: "review" as const, reason });
  if (order.plan !== "MONTHLY") return staff("not a monthly plan");
  if (!isManualMonthlyMethod(order.method)) return staff(`method ${order.method ?? "none"}`);
  if (order.providerSubscriptionId) return staff("provider subscription");
  let agreedMinor: number;
  if (ledgerPlan) {
    if (ledgerPlan.arrearsPartMinor !== 0 || ledgerPlan.openingArrearsMinor !== 0) return staff("arrears");
    if (ledgerPlan.changeAt !== null || ledgerPlan.nextMonthlyMinor !== null || ledgerPlan.nextArrearsMinor !== null)
      return staff("scheduled amount change");
    agreedMinor = ledgerPlan.monthlyMinor;
    if (ledgerPlan.periods.some((period) => period.amountMinor !== agreedMinor || period.arrearsPartMinor !== 0))
      return review("plan periods are not all the agreed amount");
    if (ledger.some((payment) => payment.amountMinor !== agreedMinor)) return review("a ledger payment is not the agreed amount");
  } else {
    agreedMinor = order.amountMinor;
    if (lastPaymentMinor === null) return review("no payment recorded");
    if (lastPaymentMinor !== agreedMinor) return review("the last payment is not the agreed amount");
  }
  if (!Number.isSafeInteger(agreedMinor) || agreedMinor <= 0) return review("no agreed amount");
  const signal = staffManagedReason(signals);
  if (signal) return staff(signal);
  if (order.refundedMinor !== 0) return review("refund");
  if (order.cancelledAt || order.archivedAt) return { ok: false, kind: "state", reason: "cancelled or archived" };
  if (order.paymentState !== "PAID" || order.enrolmentState !== "ACTIVE")
    return { ok: false, kind: "state", reason: `${order.paymentState} / ${order.enrolmentState}` };
  return { ok: true, agreedMinor, source: ledgerPlan ? "plan" : "order" };
}

export function isFlatAgreedMonthly(input: FlatAgreedInput) {
  return flatAgreedMonthly(input).ok;
}

/** An order whose months the student pays in the LMS: monthly, manual method,
 * locked terms, no ledger plan. Staff never record its months in the ledger
 * (the ledger route refuses), so a month is never counted twice. */
export function paysMonthlyInApp(order: { plan: string; method: string | null; hasTerms: boolean; hasPaymentPlan: boolean }) {
  return order.plan === "MONTHLY" && isManualMonthlyMethod(order.method) && order.hasTerms && !order.hasPaymentPlan;
}
