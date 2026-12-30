import "server-only";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { cycleFieldsForMove, graceEndFor } from "@/lib/sirah/billing-cycle";
import { decimalToMinor, SIRAH_MONTHS, SIRAH_SLUG } from "@/lib/sirah/catalog";
import { termsFor } from "@/lib/sirah/config";
import { conversionLeftovers } from "@/lib/sirah/conversion";
import { sirahIsFullScholarship } from "@/lib/sirah/fee-status";
import { SCHOLARSHIP_ORDER_VERSION } from "@/lib/sirah/scholarship-application";
import { CONVERTED_PAYING_PRICING_VERSION, MANUAL_MONTHLY_METHODS } from "@/lib/sirah/standard-monthly";
import { cancelSirahProvider } from "./sirah-admin.service";
import { getActiveFeeReduction } from "./sirah-agreed-fee.service";
import { currentSirahBillingMonth, publicSirahCohort, snapshotSirahCohort } from "./sirah-cohort.service";
import { serializable } from "./sirah-confirmation.service";
import { auditSirah, jsonValue, SirahError } from "./sirah-registration.service";
import { assertLedgerUnlocked, lockLedgerOrder } from "./sirah-settlement.service";

/**
 * Move an existing student between paying and a full scholarship, in one
 * audited action. The fee and pricingVersion always change together, and
 * whatever described the old arrangement (method, dates, cycle, discount,
 * ledger plan, card subscription) is cleared, so nothing left over can
 * misclassify the student later. What they have paid (paidCount, paidMinor,
 * payment events, ledger payments, receipts) is history and is never touched.
 */
export const CONVERSION_STARTED = "FEE_CONVERSION_STARTED";
export const CONVERSION_ABANDONED = "FEE_CONVERSION_ABANDONED";
export const CONVERTED_TO_SCHOLARSHIP = "CONVERTED_TO_SCHOLARSHIP";
export const CONVERTED_TO_PAYING = "CONVERTED_TO_PAYING";

const base = {
  orderId: z.string().min(1).max(64),
  revision: z.number().int().nonnegative(),
  reason: z.string().trim().min(3).max(500),
};
export const sirahConversionSchema = z.discriminatedUnion("to", [
  z.object({ to: z.literal("SCHOLARSHIP"), ...base }).strict(),
  z.object({
    to: z.literal("PAYING"),
    ...base,
    plan: z.enum(["MONTHLY", "ANNUAL"]),
    method: z.enum(MANUAL_MONTHLY_METHODS),
    /** In the registration's own currency: each month, or the whole course. */
    fee: z.string().trim().min(1).max(20),
  }).strict(),
]);
export type SirahConversionInput = z.infer<typeof sirahConversionSchema>;

const include = {
  paymentPlan: { include: { periods: true } },
  ledgerPayments: { select: { id: true, periodId: true } },
  events: { select: { id: true, kind: true } },
} satisfies Prisma.SirahOrderInclude;
type Order = Prisma.SirahOrderGetPayload<{ include: typeof include }>;

const CHANGED = "Another admin or the student changed this record. Reload first.";
const paidBefore = (order: Order) =>
  order.paidCount > 0 || order.events.some((event) => event.kind === "FIRST" || event.kind === "RENEWAL");

/** Every reason to refuse, checked before the card provider is contacted and
 * again when the record is written. */
function assertConvertible(order: Order, input: SirahConversionInput, now: Date) {
  if (order.revision !== input.revision) throw new SirahError(CHANGED, 409);
  if (order.archivedAt || order.excludedAt)
    throw new SirahError("Restore this record before converting it.", 409);
  if (order.enrolmentState === "COMPLETED" || (order.programmeEnd && order.programmeEnd <= now))
    throw new SirahError("The programme has ended for this registration.", 409);
  if (order.paymentState === "AWAITING_REVIEW")
    throw new SirahError("A receipt is waiting for review. Approve or reject it first.", 409);
  if (order.paymentState === "PROCESSING")
    throw new SirahError("An online payment is still processing. Check it with the provider first.", 409);
  if (order.paymentState === "REFUND_PENDING" || order.events.some((event) => event.kind === "REFUND_PENDING"))
    throw new SirahError("A refund is still in progress. Wait for it to finish first.", 409);
  // A first card checkout that stopped before its subscription reached the
  // record: there may be one at the provider that could not be cancelled here.
  if (order.providerOrderId && !order.providerSubscriptionId && order.plan === "MONTHLY" && !order.paidCount)
    throw new SirahError("An unfinished card checkout is attached. Close it first.", 409);
  const free = sirahIsFullScholarship(order), stopped = Boolean(order.cancelledAt) || order.enrolmentState === "CANCELLED";
  if (input.to === "SCHOLARSHIP") {
    if (free && !stopped && !conversionLeftovers({ ...order, hasDiscount: Boolean(order.discount), hasSubscription: Boolean(order.providerSubscriptionId), hasMonthlyPlan: Boolean(order.paymentPlan) }))
      throw new SirahError("This student is already on a full scholarship.", 409);
    return;
  }
  if (!free) throw new SirahError("Only a full scholarship can be moved to paying.", 409);
  if (stopped) throw new SirahError("This scholarship was cancelled, so it cannot be moved to paying.", 409);
  if (paidBefore(order)) {
    if (order.plan === "ANNUAL") throw new SirahError("This student has already paid for the whole course.", 409);
    if (order.paidCount >= SIRAH_MONTHS) throw new SirahError(`All ${SIRAH_MONTHS} monthly payments are already recorded.`, 409);
    if (input.plan === "ANNUAL")
      throw new SirahError("This student has monthly payments on record, so the new fee must be monthly.", 409);
  }
}

/** Which provider the attached subscription belongs to. Records edited by hand
 * may have lost the method, and it must not go on charging unnoticed. */
function subscriptionProvider(order: { method: string | null; providerSubscriptionId: string }) {
  if (order.method === "STRIPE" || order.method === "PAYPAL") return order.method;
  if (order.providerSubscriptionId.startsWith("sub_")) return "STRIPE";
  if (order.providerSubscriptionId.startsWith("I-")) return "PAYPAL";
  throw new SirahError("The card subscription on this record belongs to an unknown provider. Cancel it there and clear it first.", 409);
}

const readOrder = async (tx: Prisma.TransactionClient, orderId: string) => {
  await lockLedgerOrder(tx, orderId);
  await assertLedgerUnlocked(tx, orderId);
  const order = await tx.sirahOrder.findFirst({ where: { id: orderId, course: { slug: SIRAH_SLUG } }, include });
  if (!order) throw new SirahError("Registration not found.", 404);
  return order;
};

/** Everything the conversion changes or removes, kept in its audit row. */
const snapshot = (order: Order) => ({
  plan: order.plan, method: order.method, pricingVersion: order.pricingVersion, currency: order.currency,
  amountMinor: order.amountMinor, totalMinor: order.totalMinor, ledgerFeeMinor: order.ledgerFeeMinor, ledgerFeeCurrency: order.ledgerFeeCurrency,
  paymentState: order.paymentState, enrolmentState: order.enrolmentState, paidCount: order.paidCount, paidMinor: order.paidMinor,
  nextBillingAt: order.nextBillingAt, accessEndsAt: order.accessEndsAt, cancelledAt: order.cancelledAt, programmeEnd: order.programmeEnd,
  cycleBillingDay: order.cycleBillingDay, cycleGraceDay: order.cycleGraceDay, cycleFirstDueAt: order.cycleFirstDueAt,
  discount: order.discount, terms: order.terms,
  providerOrderId: order.providerOrderId, providerSubscriptionId: order.providerSubscriptionId, providerPlanId: order.providerPlanId, checkoutToken: order.checkoutToken,
  graceAccessUntil: order.graceAccessUntil, graceAccessReason: order.graceAccessReason, graceAccessGrantedBy: order.graceAccessGrantedBy, graceAccessGrantedAt: order.graceAccessGrantedAt,
  leftType: order.leftType, leftReason: order.leftReason, leftReasonBy: order.leftReasonBy, leftReasonAt: order.leftReasonAt,
  paymentPlan: order.paymentPlan, ledgerLinks: order.ledgerPayments.filter((payment) => payment.periodId),
});

export async function convertSirahStudent(input: SirahConversionInput, actor: string, now = new Date(), cancelProvider = cancelSirahProvider) {
  // 1. Check, and claim the card subscription, so that the webhook its
  // cancellation sends is recognised as ours (sirahSubscriptionReleased).
  const claimed = await serializable(async (tx) => {
    const order = await readOrder(tx, input.orderId);
    assertConvertible(order, input, now);
    newFee(order, input);
    if (!order.providerSubscriptionId) return null;
    const subscription = { id: order.id, providerSubscriptionId: order.providerSubscriptionId, providerPlanId: order.providerPlanId,
      method: subscriptionProvider({ ...order, providerSubscriptionId: order.providerSubscriptionId }) };
    await auditSirah(tx, order.id, actor, CONVERSION_STARTED, { subscriptionId: subscription.providerSubscriptionId, to: input.to });
    return subscription;
  });

  // 2. Stop the card payments. Nothing on the record has changed yet, so a
  // provider that refuses leaves the student exactly as they were.
  if (claimed) {
    try {
      await cancelProvider(claimed, "IMMEDIATE");
    } catch (error) {
      await prisma.$transaction((tx) => auditSirah(tx, claimed.id, actor, CONVERSION_ABANDONED, { subscriptionId: claimed.providerSubscriptionId }));
      throw error;
    }
  }

  // 3. Change the record, all at once.
  return serializable(async (tx) => {
    const order = await readOrder(tx, input.orderId);
    if (claimed && order.revision !== input.revision)
      throw new SirahError("Card payments are stopped, but the record changed meanwhile and is not converted yet. Reload and convert it again.", 409);
    assertConvertible(order, input, now);
    const fee = newFee(order, input);
    const history = paidBefore(order);
    const reduction = await getActiveFeeReduction(tx, order.id);
    const change = input.to === "SCHOLARSHIP" ? scholarshipFields(order, history) : await payingFields(tx, order, input, fee, history, now);
    await tx.sirahOrder.update({
      where: { id: order.id },
      data: {
        discount: Prisma.DbNull,
        providerOrderId: null, providerSubscriptionId: null, providerPlanId: null, checkoutToken: null,
        graceAccessUntil: null, graceAccessReason: null, graceAccessGrantedBy: null, graceAccessGrantedAt: null,
        ...change,
        revision: { increment: 1 },
      },
    });
    if (order.paymentPlan) {
      // Ledger payments are money received and stay; only their link goes.
      await tx.sirahLedgerPayment.updateMany({ where: { orderId: order.id }, data: { periodId: null } });
      await tx.sirahPaymentPeriod.deleteMany({ where: { planId: order.paymentPlan.id } });
      await tx.sirahPaymentPlan.delete({ where: { id: order.paymentPlan.id } });
    }
    // Otherwise "Clear reduced fee" would later bring the old fee back.
    if (reduction) await auditSirah(tx, order.id, actor, "AGREED_FEE_CLEARED", { reason: "Fee replaced by a conversion.", converted: true });
    await auditSirah(tx, order.id, actor, input.to === "SCHOLARSHIP" ? CONVERTED_TO_SCHOLARSHIP : CONVERTED_TO_PAYING, {
      reason: input.reason, subscriptionId: order.providerSubscriptionId, feeMinor: fee, before: snapshot(order),
    });
    return { converted: true as const, to: input.to, cardStopped: Boolean(claimed), feeMinor: fee, currency: order.currency };
  });
}

function newFee(order: Order, input: SirahConversionInput) {
  if (input.to === "SCHOLARSHIP") return 0;
  let fee: number;
  try { fee = decimalToMinor(input.fee, order.currency); }
  catch { throw new SirahError(`Enter a valid fee in ${order.currency}.`); }
  if (!(fee > 0)) throw new SirahError("The fee must be more than zero.");
  if (fee * (input.plan === "MONTHLY" ? SIRAH_MONTHS : 1) > 2147483647) throw new SirahError("The fee is too large.");
  return fee;
}

function scholarshipFields(order: Order, history: boolean) {
  return {
    pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, totalMinor: 0, ledgerFeeMinor: 0, ledgerFeeCurrency: order.currency,
    // Finance reads the plan to spread past payments, so with any on record it stays.
    ...(history ? {} : { plan: "ANNUAL" }),
    method: null,
    paymentState: ["PAID", "REFUNDED"].includes(order.paymentState) ? order.paymentState : "UNPAID",
    enrolmentState: "ACTIVE",
    nextBillingAt: null, accessEndsAt: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null,
    // A student whose payments had stopped is coming back.
    cancelledAt: null, leftType: null, leftReason: null, leftReasonBy: null, leftReasonAt: null,
  };
}

async function payingFields(tx: Prisma.TransactionClient, order: Order, input: Extract<SirahConversionInput, { to: "PAYING" }>, fee: number, history: boolean, now: Date) {
  const monthly = input.plan === "MONTHLY";
  const cohort = await publicSirahCohort(tx);
  const terms = (order.plan === input.plan && order.terms) || snapshotSirahCohort(termsFor(input.plan, order.countryCode), cohort);
  // The current month is owed from now. A student who never paid is in the
  // place of a new registration: the first payment starts their months. One
  // who paid before carries on from the months already counted.
  const due = (await currentSirahBillingMonth(now)).start;
  const cycle = { billingDay: cohort.billingDay, graceDay: cohort.graceDay };
  const graceEnd = graceEndFor(due, cycle);
  const resumes = history && order.paidCount > 0;
  return {
    pricingVersion: CONVERTED_PAYING_PRICING_VERSION,
    plan: input.plan, method: input.method, amountMinor: fee, totalMinor: monthly ? fee * SIRAH_MONTHS : fee,
    ledgerFeeMinor: monthly ? null : fee, ledgerFeeCurrency: monthly ? null : order.currency,
    terms: terms ? jsonValue(terms) : Prisma.DbNull,
    paymentState: "UNPAID",
    enrolmentState: resumes && graceEnd > now ? "ACTIVE" : "PENDING",
    ...(resumes
      ? { ...cycleFieldsForMove(due, order.paidCount, cycle), nextBillingAt: due, accessEndsAt: graceEnd }
      : { nextBillingAt: null, accessEndsAt: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null, programmeEnd: null }),
  };
}

/** True when a conversion ended this subscription on purpose. What the provider
 * then reports about it (cancelled, or a last charge that failed) says nothing
 * about the student, so the webhooks must leave their place alone. */
export async function sirahSubscriptionReleased(orderId: string, subscriptionId: string) {
  const audits = await prisma.sirahAudit.findMany({
    where: { orderId, action: { in: [CONVERSION_STARTED, CONVERSION_ABANDONED, CONVERTED_TO_SCHOLARSHIP, CONVERTED_TO_PAYING] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { action: true, detail: true },
  });
  const last = audits.filter((audit) => (audit.detail as { subscriptionId?: unknown } | null)?.subscriptionId === subscriptionId).at(-1);
  return Boolean(last) && last!.action !== CONVERSION_ABANDONED;
}
