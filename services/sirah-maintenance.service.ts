import { sirahSchemaAvailable } from "@/lib/sirah/readiness";
import type Stripe from "stripe";
import "server-only";
import { type SirahTerms } from "@/lib/sirah/config";
import { prisma } from "@/lib/prisma";
import { cancelSirahProvider } from "./sirah-admin.service";
import {
  queuePendingInvitations,
  dispatchSirahNotifications,
  queueSirahNotice,
} from "./sirah-notifications.service";
import { addMonthsClamped, serializable } from "./sirah-confirmation.service";
import { cycleGraceEnd, orderCycle } from "@/lib/sirah/billing-cycle";
import { auditSirah } from "./sirah-registration.service";
import {
  verifySirahStripeSession,
  verifySirahPaypal,
  resetUnsettledSirahCheckout,
  paypalRequest,
} from "./sirah-online.service";
import { sweepStripeDeferrals } from "./sirah-stripe-deferral.service";
import { runClassroomEmails } from "./sirah-classroom-email.service";
import { runLmsNotifications } from "@/lib/lms/notifications";
import { purgeExpiredArchivedSirahOrders } from "./sirah-records.service";
import { isPaidManualMonthly, PAID_MANUAL_MONTHLY_WITH_PLAN, PLAN_ACTIVATED_ON_PLAN } from "@/lib/sirah/plan-activation";
import { isManualMonthlyMethod, MANUAL_MONTHLY_METHODS } from "@/lib/sirah/standard-monthly";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { sirahIsFullScholarship } from "@/lib/sirah/fee-status";
import { planSnapshot } from "./sirah-payment-plan.service";

/** Minutes a checkout may sit in PROCESSING before the sweep reconciles it. */
const SIRAH_PROCESSING_GRACE_MS = 20 * 60 * 1000;

/**
 * Reconcile orders stuck in PROCESSING past the grace window. For each, a
 * read-only provider check (capture=false) confirms a genuinely settled payment
 * to PAID; otherwise the existing safe reset clears it to UNPAID. The reset
 * re-checks the provider and REFUSES to clear anything that could still settle,
 * so this never drops an order that might still pay — a refusal simply leaves it
 * PROCESSING for the next pass or manual handling.
 */
async function reconcileProcessingSirahOrders(now: Date, stripe?: Stripe) {
  const stale = new Date(now.getTime() - SIRAH_PROCESSING_GRACE_MS);
  const processing = await prisma.sirahOrder.findMany({
    where: {
      paymentState: "PROCESSING",
      updatedAt: { lte: stale },
      cancelledAt: null,
      method: { in: ["STRIPE", "PAYPAL"] },
      OR: [
        { providerOrderId: { not: null } },
        { providerSubscriptionId: { not: null } },
      ],
    },
    take: 100,
  });
  let paid = 0;
  let cleared = 0;
  let retained = 0;
  for (const order of processing) {
    try {
      const ref = order.providerOrderId || order.providerSubscriptionId!;
      if (order.method === "PAYPAL") {
        // A background job must never capture an authorised-but-uncaptured
        // order. If PayPal reports APPROVED, the payer authorised a payment that
        // is not yet captured; skip it (retained) so only the student's own
        // return/reset can settle it. The manual reset (capture-first) is
        // unchanged. On an unreadable status, skip conservatively.
        const live = await paypalRequest(
          order.plan === "ANNUAL"
            ? `/v2/checkout/orders/${ref}`
            : `/v1/billing/subscriptions/${ref}`,
        ).catch(() => null);
        if (!live || live.status === "APPROVED") {
          retained++;
          continue;
        }
        // Read-only confirmation only: capture=false never charges.
        await verifySirahPaypal(order.id, ref, false).catch(() => {});
      } else if (order.method === "STRIPE" && order.providerOrderId)
        // Stripe confirmation only ever confirms an already-paid session.
        await verifySirahStripeSession(
          order.id,
          order.providerOrderId,
          stripe,
        ).catch(() => {});
      const after = await prisma.sirahOrder.findUnique({
        where: { id: order.id },
      });
      if (!after) continue;
      if (after.paymentState === "PAID") {
        paid++;
        continue;
      }
      if (after.paymentState !== "PROCESSING") continue;
      // Still unsettled: clear via the same safety the student's "close unpaid
      // checkout" button uses. Throws (and is caught) if it might still settle.
      try {
        await resetUnsettledSirahCheckout(order.id, order.userId, { stripe });
        cleared++;
      } catch {
        retained++;
      }
    } catch {
      retained++;
    }
  }
  return { scanned: processing.length, paid, cleared, retained };
}
/** The order's receipt under review was sent early (submitSirahEvidence with
 * cycleDueAt) for the cycle now due: the latest submission is marked early
 * and names this same next billing date. */
async function earlyReceiptInReview(order: { id: string; paymentState: string; nextBillingAt: Date | null }) {
  if (order.paymentState !== "AWAITING_REVIEW" || !order.nextBillingAt) return false;
  const latest = await prisma.sirahAudit.findFirst({
    where: { orderId: order.id, action: "EVIDENCE_SUBMITTED" },
    orderBy: { createdAt: "desc" },
    select: { detail: true },
  });
  const detail = latest?.detail as { early?: unknown; cycleDueAt?: unknown } | null | undefined;
  return detail?.early === true && typeof detail.cycleDueAt === "string" &&
    Date.parse(detail.cycleDueAt) === order.nextBillingAt.getTime();
}
/** `options.stripe` is a test seam; production callers pass nothing and the
 * sweep uses the configured Sīrah Stripe client exactly as before. */
export async function maintainSirahOrders(options: { stripe?: Stripe } = {}) {
  if (!(await sirahSchemaAvailable()))
    return { available: false, reason: "Database migration pending" };
  const now = new Date();
  const reconciledProcessing = await reconcileProcessingSirahOrders(
    now,
    options.stripe,
  );
  const ended = await prisma.sirahOrder.findMany({
    where: {
      OR: [{ programmeEnd: { lte: now } }, {
        // Monthly-plan students are never paused here: their access follows
        // the paid ledger periods and the cohort grace day.
        accessEndsAt: { lte: now },
        NOT: [PLAN_ACTIVATED_ON_PLAN, PAID_MANUAL_MONTHLY_WITH_PLAN],
      }],
      enrolmentState: { in: ["ACTIVE", "PENDING"] },
      archivedAt: null,
    },
    take: 100,
  });
  const failures: string[] = [];
  for (const order of ended) {
    // A free place has no paid period to run out: dates left from an earlier
    // paying plan must not pause it. The programme's own end still applies.
    if (sirahIsFullScholarship(order) && !order.cancelledAt && (!order.programmeEnd || order.programmeEnd > now)) continue;
    try {
      if (
        order.plan === "MONTHLY" &&
        isManualMonthlyMethod(order.method) &&
        !order.cancelledAt &&
        order.paidCount > 0 &&
        order.paidCount < 12 &&
        !["REFUNDED", "REFUND_PENDING"].includes(order.paymentState) &&
        order.programmeEnd &&
        order.programmeEnd > now
      ) {
        // An unpaid manual renewal pauses access; it must remain receiptable,
        // rather than becoming a terminal completed programme.
        if (order.enrolmentState === "PENDING" && order.paymentState !== "PAID")
          continue;
        await serializable(async (tx) => {
          const changed = await tx.sirahOrder.updateMany({
            where: { id: order.id, revision: order.revision },
            data: {
              enrolmentState: "PENDING",
              ...(order.paymentState === "PAID"
                ? { paymentState: "UNPAID" }
                : {}),
              revision: { increment: 1 },
            },
          });
          if (changed.count && order.enrolmentState === "ACTIVE")
            await auditSirah(
              tx,
              order.id,
              "system:maintenance",
              "MANUAL_PAID_PERIOD_ENDED",
              {},
            );
        });
        continue;
      }
      if (
        order.plan === "MONTHLY" &&
        order.paymentState === "FAILED" &&
        !order.cancelledAt &&
        ((order.terms as SirahTerms | null)?.failedPaymentGraceDays ||
          orderCycle(order)) &&
        (!order.programmeEnd || order.programmeEnd > now)
      ) {
        await prisma.$transaction(async (tx) => {
          const changed = await tx.sirahOrder.updateMany({
            where: {
              id: order.id,
              paymentState: "FAILED",
              enrolmentState: "ACTIVE",
              accessEndsAt: { lte: now },
            },
            data: { enrolmentState: "PENDING", revision: { increment: 1 } },
          });
          if (changed.count)
            await auditSirah(
              tx,
              order.id,
              "system:maintenance",
              "RENEWAL_GRACE_EXPIRED",
              {},
            );
        });
        continue; // Keep the existing subscription available for verified recovery.
      }
      await cancelSirahProvider(order, "IMMEDIATE");
      await prisma.$transaction(async (tx) => {
        await tx.sirahOrder.update({
          where: { id: order.id },
          data: {
            nextBillingAt: null,
            enrolmentState: order.cancelledAt ? "CANCELLED" : "COMPLETED",
          },
        });
        await auditSirah(
          tx,
          order.id,
          "system:maintenance",
          "PROGRAMME_BOUNDARY",
          {},
        );
      });
    } catch {
      failures.push(order.reference);
    }
  }
  const refunds = await prisma.sirahOrder.findMany({
    where: {
      refundedMinor: { gt: 0 },
      providerSubscriptionId: { not: null },
      cancelledAt: null,
      archivedAt: null,
    },
    take: 100,
  });
  for (const order of refunds) {
    if ((order.terms as SirahTerms | null)?.refundBilling !== "CANCEL")
      continue;
    try {
      await cancelSirahProvider(order, "IMMEDIATE");
      await prisma.$transaction(async (tx) => {
        await tx.sirahOrder.update({
          where: { id: order.id },
          data: { cancelledAt: new Date(), nextBillingAt: null },
        });
        await auditSirah(
          tx,
          order.id,
          "system:maintenance",
          "REFUND_BILLING_CANCELLED",
          {},
        );
      });
    } catch {
      failures.push(order.reference);
    }
  }
  const due = await prisma.sirahOrder.findMany({
    where: {
      plan: "MONTHLY",
      enrolmentState: { in: ["ACTIVE", "PENDING"] },
      cancelledAt: null,
      nextBillingAt: { lte: now },
      paidCount: { lt: 12 },
      method: { in: [...MANUAL_MONTHLY_METHODS] },
      archivedAt: null,
      NOT: PLAN_ACTIVATED_ON_PLAN,
    },
    include: { paymentPlan: { select: { id: true } } },
    take: 100,
  });
  for (const order of due) {
    // Owes nothing, whatever due date is left on the order: no reminder.
    if (sirahIsFullScholarship(order)) continue;
    // Paid early: this cycle's receipt is already with the team, so no
    // "payment due" reminder. Ordinary due and overdue orders are unaffected.
    if (await earlyReceiptInReview(order)) continue;
    const onLedgerPlan = !!order.paymentPlan && isPaidManualMonthly(order);
    if (onLedgerPlan) {
      const month = pakistanCalendarDate(order.nextBillingAt!).slice(0, 7);
      // Unreadable plan: remind as before rather than fail the whole sweep.
      const period = (await planSnapshot(prisma, order.id, now).catch(() => null))?.periods.find((item) => item.periodMonth === month);
      if (period?.status === "PAID") continue;
    }
    await prisma.$transaction(async (tx) => {
      await queueSirahNotice(
        tx,
        order.id,
        "RENEWAL_DUE",
        order.nextBillingAt!.toISOString(),
      );
      // Cohort cycle: the renewal is now due and unpaid, but access stays
      // open through the grace day; the boundary pass above pauses it after.
      // A ledger plan keeps its state: its periods decide access.
      if (onLedgerPlan) return;
      const graceEnd = cycleGraceEnd(order, order.nextBillingAt!);
      if (order.paymentState === "PAID")
        await tx.sirahOrder.updateMany({
          where: {
            id: order.id,
            revision: order.revision,
            paymentState: "PAID",
          },
          data: graceEnd
            ? {
                paymentState: "UNPAID",
                accessEndsAt: new Date(
                  Math.min(
                    graceEnd.getTime(),
                    order.programmeEnd?.getTime() ?? Infinity,
                  ),
                ),
                revision: { increment: 1 },
              }
            : {
                paymentState: "UNPAID",
                enrolmentState: "PENDING",
                accessEndsAt: order.programmeStart
                  ? addMonthsClamped(order.programmeStart, order.paidCount)
                  : order.nextBillingAt,
                revision: { increment: 1 },
              },
        });
    });
  }
  // Card charges still to be moved past a month paid another way.
  const cardDeferrals = await sweepStripeDeferrals(options.stripe, now).catch(() => ({ error: "Card deferral pass failed." }));
  await queuePendingInvitations();
  const notifications = await dispatchSirahNotifications();
  // Classroom email (welcome backstop, class reminders, announcements). Its
  // own failure is reported, never allowed to fail the payment sweep.
  const classroomEmail = await runClassroomEmails(now).catch(() => ({ available: true, error: "Classroom email pass failed." }));
  // LMS notifications (class starting soon, then any queued notice emails).
  // Same isolation: its failure is reported, never fails the payment sweep.
  const lmsNotifications = await runLmsNotifications(now).catch(() => ({ available: true, error: "LMS notification pass failed." }));
  // Hard-delete orders archived (admin "Delete") more than 7 days ago. This is
  // the only place an order is ever deleted. Its failure never fails the sweep.
  const archivePurge = await purgeExpiredArchivedSirahOrders(now).catch(() => {
    console.warn("[sirah-archive-purge] pass failed; nothing was deleted by it.");
    return { error: "Archive purge pass failed." };
  });
  return {
    ended: ended.length,
    manualReminders: due.length,
    reconciledProcessing,
    failures,
    cardDeferrals,
    ...notifications,
    classroomEmail,
    lmsNotifications,
    archivePurge,
  };
}
