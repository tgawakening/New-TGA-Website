import { SCHOLARSHIP_ORDER_VERSION } from "@/lib/sirah/scholarship-application";
import { canRecoverSirahManualPayment } from "@/lib/sirah/manual-review";
import { planReferenceAuditId } from "@/lib/sirah/plan-activation";
import "server-only";
import { Prisma, type SirahOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  SIRAH_TITLE,
  SIRAH_MONTHS,
  type SirahMethod,
} from "@/lib/sirah/catalog";
import { getGroupInvitation } from "@/lib/sirah/config";
import {
  afterCyclePayment,
  cycleAccessCeiling,
  orderCycle,
  startCycle,
  type CycleFields,
} from "@/lib/sirah/billing-cycle";
import { sirahBillingCycle } from "./sirah-billing-cycle.service";
import {
  auditSirah,
  jsonValue,
  SirahError,
} from "./sirah-registration.service";
import {
  queueSirahNotice,
  dispatchSirahNotifications,
} from "./sirah-notifications.service";
import { monthEndingAt } from "@/lib/sirah/stripe-deferral";
import { requestStripeDeferral, settleStripeDeferrals } from "./sirah-stripe-deferral.service";
import { isManualMonthlyMethod } from "@/lib/sirah/standard-monthly";
import { sirahGraceAccessActive } from "@/lib/sirah/fee-status";
export async function serializable<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10000,
        timeout: 20000,
      });
    } catch (error) {
      if (
        attempt < 3 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2034", "P2002"].includes(error.code)
      )
        continue;
      throw error;
    }
  }
}
export function addMonthsClamped(date: Date, months: number) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, last));
  return result;
}
export type VerifiedSirahPayment = {
  eventId: string;
  orderId: string;
  provider: SirahMethod | "EASYPAISA" | "CASH" | "OTHER";
  amountMinor: number;
  currency: string;
  actor: string;
  kind?: "FIRST" | "RENEWAL";
  note?: string;
  expectedRevision?: number;
  allowCancelledTransfer?: boolean;
  allowUnsubmittedManual?: boolean;
  receivedAt?: Date;
  suppressNotices?: boolean;
  /** Manual first monthly payment only: when the money was paid, which the
   * cohort cycle starts from instead of the moment it is recorded (staff
   * entering a payment days later must not move the student's renewal). */
  cycleAnchorAt?: Date;
};
export async function confirmSirahPaymentInTransaction(tx: Prisma.TransactionClient, input: VerifiedSirahPayment) {
    if (input.eventId.startsWith("manual:") && await tx.sirahAudit.findUnique({ where: { id: planReferenceAuditId(input.eventId) }, select: { id: true } }))
      throw new SirahError("This payment reference was already used to approve a monthly plan.", 409);
    const seen = await tx.sirahPaymentEvent.findUnique({
      where: { id: input.eventId },
    });
    if (seen) {
      if (
        seen.orderId !== input.orderId ||
        seen.amountMinor !== input.amountMinor ||
        seen.currency !== input.currency
      )
        throw new SirahError(
          "This payment reference is already recorded against a different registration or amount (payment event identity mismatch). Use the transfer's own reference, or reconcile it with the registration it already credited.",
        );
      return { duplicate: true };
    }
    const order = await tx.sirahOrder.findUniqueOrThrow({
      where: { id: input.orderId },
    });
    const recovery = input.allowUnsubmittedManual === true &&
      input.expectedRevision !== undefined && !!input.note?.trim() &&
      isManualMonthlyMethod(input.provider) &&
      canRecoverSirahManualPayment(order);
    const method = order.method || (recovery ? input.provider : null);
    if (
      order.currency !== input.currency ||
      order.amountMinor !== input.amountMinor ||
      method !== input.provider
    )
      throw new SirahError(
        "Payment amount, currency or method does not match the locked order.",
      );
    if (
      input.expectedRevision !== undefined &&
      (input.expectedRevision !== order.revision ||
        (order.paymentState !== "AWAITING_REVIEW" && !recovery &&
          !(
            input.allowCancelledTransfer &&
            order.enrolmentState === "CANCELLED" &&
            order.paidCount === 0
          )))
    )
      throw new SirahError(
        "This submission has already changed or been reviewed.",
        409,
      );
    if (order.paidCount >= (order.plan === "ANNUAL" ? 1 : SIRAH_MONTHS))
      throw new SirahError(
        "Programme payment limit reached; additional payment requires reconciliation.",
      );
    const terminal =
      ["CANCELLED", "COMPLETED"].includes(order.enrolmentState) ||
      ["REFUNDED", "REFUND_PENDING"].includes(order.paymentState) ||
      !!order.cancelledAt ||
      (!!order.programmeEnd && order.programmeEnd <= new Date());
    if (recovery)
      await auditSirah(tx, order.id, input.actor, "MANUAL_PAYMENT_RECOVERED", {
        previousMethod: order.method, previousPaymentState: order.paymentState,
        method, note: input.note, staffVerifiedWithoutStudentSubmission: true,
      });
    await tx.sirahPaymentEvent.create({
      data: {
        id: input.eventId,
        orderId: order.id,
        provider: input.provider,
        amountMinor: input.amountMinor,
        currency: input.currency,
        kind: order.paidCount ? "RENEWAL" : "FIRST",
        ...(input.receivedAt ? { createdAt: input.receivedAt } : {}),
      },
    });
    const now = new Date();
    const start = order.programmeStart || now;
    // Cohort billing cycle (lib/sirah/billing-cycle.ts). On the first monthly
    // payment the method decides: bank / JazzCash / EasyPaisa (the manual
    // monthly methods, lib/sirah/standard-monthly.ts) start the cycle from this
    // verified payment; Stripe keeps exactly the cycle its checkout sent to
    // Stripe (or none, for a checkout made before the cycle existed); PayPal
    // bills on its own anniversary schedule, so never a cycle. Orders without
    // cycle fields keep the legacy anniversary schedule.
    const firstMonthly =
      order.plan === "MONTHLY" && order.paidCount === 0 && !terminal;
    const joinCycle =
      firstMonthly && isManualMonthlyMethod(method)
        ? startCycle(input.cycleAnchorAt ?? start, await sirahBillingCycle(tx))
        : null;
    const leaveCycle = firstMonthly && method === "PAYPAL" && !!orderCycle(order);
    const effective = joinCycle
      ? { ...order, ...joinCycle }
      : leaveCycle
        ? { ...order, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null }
        : order;
    const cycled =
      order.plan === "MONTHLY"
        ? afterCyclePayment(effective, order.paidCount + 1)
        : null;
    const end =
      joinCycle?.programmeEnd ||
      order.programmeEnd ||
      addMonthsClamped(start, SIRAH_MONTHS);
    const next =
      order.plan === "MONTHLY" && order.paidCount + 1 < SIRAH_MONTHS
        ? cycled
          ? cycled.nextBillingAt
          : addMonthsClamped(start, order.paidCount + 1)
        : null;
    let registrationId = order.registrationId;
    const legacyProvider = input.provider === "CASH" || input.provider === "OTHER" ? null : input.provider;
    if (!registrationId && legacyProvider) {
      const registration = await tx.registration.create({
        data: {
          userId: order.userId,
          courseId: order.courseId,
          selectedCountryCode: order.countryCode,
          selectedCountryName: order.countryName,
          selectedCurrency: order.currency,
          baseAmount: order.discount ? (order.discount as { originalAmountMinor: number }).originalAmountMinor : order.amountMinor,
          couponDiscountAmount: order.discount ? (order.discount as { originalAmountMinor: number }).originalAmountMinor - order.amountMinor : 0,
          finalAmount: order.amountMinor,
          paymentMethod: legacyProvider,
          paymentReference: order.reference,
          status: terminal ? "PAID" : "ACTIVE",
          pricingSnapshot: jsonValue({
            courseTitle: SIRAH_TITLE,
            batchCode: order.batchCode,
            pricingVersion: order.pricingVersion,
            discount: order.discount,
            currency: order.currency,
            chargeCurrency: order.currency,
            chargeAmount: order.amountMinor,
            months: SIRAH_MONTHS,
            selectedPaymentPlanType:
              order.plan === "ANNUAL" ? "FULL_COURSE" : "SUBSCRIPTION",
            terms: order.terms,
          }),
        },
      });
      registrationId = registration.id;
      await tx.payment.create({
        data: {
          registrationId,
          provider: legacyProvider,
          providerPaymentId: input.eventId,
          amount: order.amountMinor,
          currency: order.currency,
          status: "CONFIRMED",
          paidAt: input.receivedAt || now,
        },
      });
      const existing = await tx.enrollment.findUnique({
        where: {
          userId_courseId: { userId: order.userId, courseId: order.courseId },
        },
      });
      // Preserve earlier batch enrolments and receipts. Current-batch access also checks SirahOrder.
      if (!existing)
        await tx.enrollment.create({
          data: {
            userId: order.userId,
            courseId: order.courseId,
            registrationId,
            status: terminal ? "PENDING" : "ACTIVE",
            activatedAt: terminal ? null : now,
          },
        });
    }
    await tx.sirahOrder.update({
      where: { id: order.id },
      data: {
        registrationId,
        method,
        paymentState: ["REFUNDED", "REFUND_PENDING"].includes(
          order.paymentState,
        )
          ? order.paymentState
          : "PAID",
        enrolmentState: terminal ? order.enrolmentState : "ACTIVE",
        paidMinor: { increment: input.amountMinor },
        paidCount: { increment: 1 },
        programmeStart: start,
        programmeEnd: end,
        ...(joinCycle || leaveCycle
          ? {
              cycleBillingDay: effective.cycleBillingDay,
              cycleGraceDay: effective.cycleGraceDay,
              cycleFirstDueAt: effective.cycleFirstDueAt,
            }
          : {}),
        nextBillingAt: terminal ? null : next,
        ...(!terminal
          ? {
              // Manual monthly: paid through the next due date; on the cohort
              // cycle access also runs through that month's grace day.
              accessEndsAt:
                order.plan === "MONTHLY" &&
                isManualMonthlyMethod(method)
                  ? cycled
                    ? cycled.graceEnd
                    : addMonthsClamped(start, order.paidCount + 1)
                  : null,
            }
          : {}),
        ...(!order.paidCount && !terminal
          ? {
              invitationState: getGroupInvitation(order.countryCode)
                ? "QUEUED"
                : "PENDING",
            }
          : {}),
        revision: { increment: 1 },
      },
    });
    // --- Discount redemption bookkeeping (ADDITIVE; no money logic changed) ---
    // Record the redemption exactly once, on the first paid event for an order
    // that used a personal code. This runs inside the same serializable, event-
    // id-idempotent transaction: a duplicate webhook returns at `seen` above, so
    // replays never reach here. The conditional updateMany (guarded on the read
    // redeemedCount) means two different orders can never push a single-use code
    // past its maxRedemptions.
    const grantId =
      order.paidCount === 0
        ? (order.discount as { grantId?: string } | null)?.grantId
        : undefined;
    if (grantId) {
      const grant = await tx.sirahManualDiscount.findUnique({
        where: { id: grantId },
      });
      if (grant && grant.redeemedCount < grant.maxRedemptions) {
        const redeemer = await tx.user.findUnique({
          where: { id: order.userId },
          select: { email: true },
        });
        await tx.sirahManualDiscount.updateMany({
          where: { id: grantId, redeemedCount: grant.redeemedCount },
          data: {
            redeemedCount: { increment: 1 },
            // Lock-on-first-use: bind the code to the first redeeming student.
            ...(grant.redeemedCount === 0
              ? { redeemedEmail: redeemer?.email ?? null, redeemedOrderId: order.id }
              : {}),
          },
        });
      }
    }
    await auditSirah(tx, order.id, input.actor, "PAYMENT_VERIFIED", {
      provider: input.provider,
      eventId: input.eventId,
      amountMinor: input.amountMinor,
      currency: input.currency,
      note: input.note || null,
      terminal,
    });
    // Paid another way while a card subscription is still active: the card must
    // skip this month (services/sirah-stripe-deferral.service.ts).
    if (order.plan === "MONTHLY" && !terminal && !["STRIPE", "PAYPAL"].includes(input.provider))
      await requestStripeDeferral(tx, order, {
        month: monthEndingAt(next ?? end),
        source: `event:${input.eventId}`,
        actor: input.actor,
      });
    if (!input.suppressNotices) await queueSirahNotice(
      tx,
      order.id,
      terminal
        ? "PAYMENT_RECONCILIATION"
        : order.paidCount
          ? "RENEWED"
          : "CONFIRMED",
      input.eventId,
      input.note,
    );
    return { duplicate: false };
}
export async function confirmSirahPayment(input: VerifiedSirahPayment) {
  const result = await serializable((tx) => confirmSirahPaymentInTransaction(tx, input));
  return afterSirahPaymentConfirmed(input.orderId, result);
}
/** Delivery that follows a committed confirmation (shared by every caller of
 * confirmSirahPaymentInTransaction that owns its own transaction). */
export async function afterSirahPaymentConfirmed<T extends { duplicate: boolean }>(orderId: string, result: T) {
  await dispatchSirahNotifications(orderId).catch(() => {});
  // The payment stands whatever Stripe answers; the sweep retries the rest.
  await settleStripeDeferrals(orderId).catch(() => {});
  // The classroom welcome follows a first confirmation. Outside the payment
  // transaction and best effort: the sweep queues any welcome missed here.
  // (Loaded lazily: the classroom email service imports canAccessSirah from here.)
  if (!result.duplicate)
    await import("./sirah-classroom-email.service")
      .then(async ({ queueWelcomeForOrder, dispatchClassroomEmails }) => {
        if (await queueWelcomeForOrder(orderId)) await dispatchClassroomEmails({ limit: 5 });
      })
      .catch(() => {});
  return result;
}
export function canAccessSirah(
  order: Pick<SirahOrder, "enrolmentState" | "paidCount" | "programmeEnd"> & CycleFields & {
    accessEndsAt?: Date | null;
    pricingVersion?: string;
    amountMinor?: number;
    plan?: SirahOrder["plan"];
    method?: SirahOrder["method"];
    programmeStart?: Date | null;
    graceAccessUntil?: Date | null;
    cancelledAt?: Date | null;
  },
  now = new Date(),
) {
  // A full scholarship (sirahIsFullScholarship) is a free place for the whole
  // programme. A student moved to one from a paying plan keeps the old method,
  // plan, payment count and dates on the order, and the maintenance sweep may
  // have set them to PENDING: none of that may lock them out. Free places are
  // created only on approval, so PENDING never means "not approved yet". A
  // cancelled one (removed, or left) gets nothing extra here.
  if (order.pricingVersion === SCHOLARSHIP_ORDER_VERSION && order.amountMinor === 0 &&
      order.enrolmentState !== "CANCELLED" && !order.cancelledAt)
    return !order.programmeEnd || order.programmeEnd > now;
  // Staff "pay later" grace (lib/sirah/fee-status.ts): any enrolment but a
  // cancelled one (ACTIVE, COMPLETED or PENDING, as owing students are moved
  // to PENDING when access lapses) inside the programme gets in until
  // graceAccessUntil, whatever it has paid. It deliberately skips the
  // PENDING state and the paid-through limits below (accessEndsAt and, for
  // bank / JazzCash monthly payers, the paid-count ceiling), since those are
  // exactly what lapse for an unpaid month. Otherwise the rule below is
  // unchanged.
  if (sirahGraceAccessActive(order, now) && !order.cancelledAt && (!order.programmeEnd || order.programmeEnd > now))
    return true;
  // Also protect pre-fix rows with a null/overlong accessEndsAt. A receipt
  // buys a month of the programme schedule, never the whole year. On the
  // cohort cycle that month runs to a billing day, plus its grace period.
  const manual =
    order.plan === "MONTHLY" &&
    isManualMonthlyMethod(order.method);
  const manualEnd = !manual
    ? null
    : orderCycle(order)
      ? cycleAccessCeiling(order)
      : order.programmeStart
        ? addMonthsClamped(
            order.programmeStart,
            Math.min(order.paidCount, SIRAH_MONTHS),
          )
        : null;
  return (
    (!manualEnd || manualEnd > now) &&
    (order.paidCount > 0 || order.pricingVersion === SCHOLARSHIP_ORDER_VERSION) &&
    ["ACTIVE", "COMPLETED"].includes(order.enrolmentState) &&
    (!order.programmeEnd || order.programmeEnd > now) &&
    (!order.accessEndsAt || order.accessEndsAt > now)
  );
}
