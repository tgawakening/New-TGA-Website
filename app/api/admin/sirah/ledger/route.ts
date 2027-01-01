import { prisma } from "@/lib/prisma";
import { paysPlanByReceipt, PERIOD_CORRECTED_ACTION } from "@/lib/sirah/plan-activation";
import { paysMonthlyInApp } from "@/lib/sirah/standard-monthly";
import { decimalToMinor } from "@/lib/sirah/catalog";
import { checkSirahOrigin, privateJson, sirahFullStudentStaff, sirahFullAdmin, sirahReadAccess, sirahResponseError, sirahSuperAdmin } from "@/lib/sirah/http";
import { recordAdminAction } from "@/lib/audit/admin-log";
import type { StaffActor } from "@/lib/auth/admin-actor";
import { serializable } from "@/services/sirah-confirmation.service";
import { assertLedgerUnlocked, lockLedgerOrder } from "@/services/sirah-settlement.service";
import { getActiveFeeReduction } from "@/services/sirah-agreed-fee.service";
import { auditSirah, SirahError } from "@/services/sirah-registration.service";
import { sirahBillingCycle } from "@/services/sirah-billing-cycle.service";
import { clearRejectedPlanReceipt } from "@/services/sirah-plan-receipt.service";
import { freezePeriods, planSnapshot, savePaymentPlan } from "@/services/sirah-payment-plan.service";
import { requestStripeDeferral, settleStripeDeferrals, withdrawStripeDeferral } from "@/services/sirah-stripe-deferral.service";
import { addChargeMonths, chargeMonth, isStripeSubscriptionId, PAID_MONTH } from "@/lib/sirah/stripe-deferral";
import { creditMonthlyPayment, isInAppMonthlyOrder, previewMonthlyCredit } from "@/services/sirah-monthly-credit.service";

const CARD_ALREADY_MOVED = "The card's next charge was already moved because of this payment, and it is not moved back automatically. If the card should be charged for that month after all, change the date in Stripe.";
/** What happened to the card, for the staff member who recorded the payment. */
async function cardChargeMessage(orderId: string) {
  return (await settleStripeDeferrals(orderId).catch(() => [])).map((result) => result.message).join(" ") || null;
}

export async function GET(request: Request) {
  try {
    const access = await sirahReadAccess(request);
    if (!access.fullStudentAccess) throw new SirahError("The payment ledger is for the Super Admin and Admins only.", 403);
    const id = new URL(request.url).searchParams.get("id") || "";
    const order = await prisma.sirahOrder.findUnique({ where: { id }, select: { currency: true, amountMinor: true, providerSubscriptionId: true, cancelledAt: true, ledgerFeeMinor: true, ledgerFeeCurrency: true, settlements: { where: { status: "PENDING" }, select: { id: true, currency: true, amountMinor: true }, take: 1 }, ledgerPayments: { orderBy: { receivedAt: "desc" } }, agreement: { select: { filename: true } } } });
    if (!order) throw new SirahError("Registration not found.", 404);
    const plan = await planSnapshot(prisma, id);
    // An agreed monthly student without a plan pays their months in the app:
    // staff credit a month received outside it here (or see why they cannot).
    const full = plan ? null : await prisma.sirahOrder.findUnique({ where: { id }, select: { plan: true, method: true, terms: true } });
    const monthlyCredit = full && isInAppMonthlyOrder(full, false) ? await previewMonthlyCredit(id) : null;
    // With an active card subscription and no ledger plan, staff say which month
    // a received payment covers, so the card can skip it.
    const { amountMinor: monthlyMinor, providerSubscriptionId, cancelledAt, ...ledger } = order;
    const cardSubscription = isStripeSubscriptionId(providerSubscriptionId) && !cancelledAt
      ? { monthlyMinor, months: [-1, 0, 1, 2, 3].map((offset) => chargeMonth(addChargeMonths(new Date(), offset))) }
      : null;
    return privateJson({ ...ledger, cardSubscription, cycle: plan?.cycle ?? await sirahBillingCycle(), paymentPlan: plan, monthlyCredit });
  } catch (error) { return sirahResponseError(error); }
}

export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const body = await request.json();
    // Removing a payment hard-deletes the ledger row: env Super Admin only.
    // Correcting a payment's period: any full admin (Super Admin or Admin).
    // Everything else (fee, plan, payment): full admins (Super Admin or Admin).
    const staff: StaffActor =
      body.action === "removePayment" ? await sirahSuperAdmin(request, "Only the Super Admin can remove a recorded payment.")
      : body.action === "correctPeriod" ? await sirahFullAdmin(request)
      : await sirahFullStudentStaff(request);
    const actor = staff.label;
    if (typeof body.id !== "string") throw new SirahError("Invalid registration.");
    const order = await prisma.sirahOrder.findUnique({ where: { id: body.id }, select: { id: true, currency: true } });
    if (!order) throw new SirahError("Registration not found.", 404);
    if (body.action === "removePayment") {
      if (typeof body.paymentId !== "string" || !body.paymentId) throw new SirahError("Choose a payment to remove.");
      const cardMoved = await serializable(async tx => {
        await lockLedgerOrder(tx, order.id);
        await assertLedgerUnlocked(tx, order.id);
        const payment = await tx.sirahLedgerPayment.findFirst({ where: { id: body.paymentId, orderId: order.id } });
        if (!payment) throw new SirahError("Payment not found for this registration.", 404);
        await auditSirah(tx, order.id, actor, "LEDGER_PAYMENT_REMOVED", { paymentId: payment.id, amountMinor: payment.amountMinor, currency: payment.currency, method: payment.method, receivedAt: payment.receivedAt, note: payment.note, periodId: payment.periodId, createdBy: payment.createdBy });
        const removed = await tx.sirahLedgerPayment.deleteMany({ where: { id: payment.id, orderId: order.id } });
        if (removed.count !== 1) throw new SirahError("The payment changed. Please refresh and retry.", 409);
        await recordAdminAction(staff, { action: "LEDGER_PAYMENT_REMOVED", targetType: "sirah_order", targetId: order.id, details: { paymentId: payment.id, amountMinor: payment.amountMinor, currency: payment.currency } }, tx);
        return withdrawStripeDeferral(tx, order.id, `ledger:${payment.id}`, actor);
      });
      return privateJson({ ok: true, cardCharge: cardMoved ? CARD_ALREADY_MOVED : null });
    }
    if (body.action === "correctPeriod") {
      if (typeof body.paymentId !== "string" || typeof body.fromPeriodId !== "string" || typeof body.periodMonth !== "string" ||
          typeof body.reason !== "string" || body.reason.trim().length < 5 || body.reason.length > 1000)
        throw new SirahError("Choose a payment and period and explain the correction.");
      const cardMoved = await serializable(async tx => {
        await lockLedgerOrder(tx, order.id);
        await assertLedgerUnlocked(tx, order.id);
        const payment = await tx.sirahLedgerPayment.findFirst({ where: { id: body.paymentId, orderId: order.id } });
        if (!payment || payment.periodId !== body.fromPeriodId || payment.currency !== order.currency || payment.amountMinor <= 0)
          throw new SirahError("The payment changed. Refresh and review the correction.", 409);
        const plan = await freezePeriods(tx, order.id);
        const source = plan?.periods.find(item => item.id === payment.periodId);
        const target = plan?.periods.find(item => item.periodMonth === body.periodMonth);
        if (!source || !target?.id || target.id === source.id || target.amountMinor - target.paidMinor < payment.amountMinor)
          throw new SirahError("Choose a different period with enough unpaid balance for this payment.", 409);
        const updated = await tx.sirahLedgerPayment.updateMany({ where: { id: payment.id, orderId: order.id, periodId: source.id }, data: { periodId: target.id } });
        if (updated.count !== 1) throw new SirahError("The payment changed. Refresh and retry.", 409);
        await auditSirah(tx, order.id, actor, PERIOD_CORRECTED_ACTION, { paymentId: payment.id, fromPeriodId: source.id, fromPeriodMonth: source.periodMonth, toPeriodId: target.id, toPeriodMonth: target.periodMonth, amountMinor: payment.amountMinor, currency: payment.currency, reason: body.reason.trim() });
        await recordAdminAction(staff, { action: "LEDGER_PERIOD_CORRECTED", targetType: "sirah_order", targetId: order.id, details: { paymentId: payment.id, fromPeriodMonth: source.periodMonth, toPeriodMonth: target.periodMonth } }, tx);
        const moved = await withdrawStripeDeferral(tx, order.id, `ledger:${payment.id}`, actor);
        if (target.amountMinor - target.paidMinor === payment.amountMinor)
          await requestStripeDeferral(tx, await tx.sirahOrder.findUniqueOrThrow({ where: { id: order.id }, select: { id: true, providerSubscriptionId: true, cancelledAt: true } }), { month: target.periodMonth, source: `ledger:${payment.id}`, actor });
        return moved;
      });
      const cardCharge = await cardChargeMessage(order.id);
      return privateJson({ ok: true, cardCharge: [cardMoved ? CARD_ALREADY_MOVED : null, cardCharge].filter(Boolean).join(" ") || null });
    }
    if (body.action === "plan") {
      await serializable(async tx => {
        await lockLedgerOrder(tx, order.id);
        await assertLedgerUnlocked(tx, order.id);
        const current = await tx.sirahOrder.findUniqueOrThrow({ where: { id: order.id }, select: { currency: true, archivedAt: true } });
        if (current.currency !== order.currency) throw new SirahError("Registration currency changed. Try again.", 409);
        if (current.archivedAt) throw new SirahError("Restore this registration before setting a plan.", 409);
        const mismatch = await tx.sirahLedgerPayment.findFirst({ where: { orderId: order.id, currency: { not: order.currency } }, select: { id: true } });
        if (mismatch) throw new SirahError("Ledger currencies differ; reconcile them before setting a plan.", 409);
        const saved = await savePaymentPlan(tx, order.id, order.currency, body);
        await recordAdminAction(staff, { action: "LEDGER_PLAN_SAVED", targetType: "sirah_order", targetId: order.id, details: { currency: order.currency, monthlyMinor: saved.monthlyMinor } }, tx);
        await auditSirah(tx, order.id, actor, "PAYMENT_PLAN_SAVED", { currency: order.currency, billingDay: saved.billingDay, firstDueAt: saved.firstDueAt, monthlyMinor: saved.monthlyMinor, arrearsPartMinor: saved.arrearsPartMinor, openingArrearsMinor: saved.openingArrearsMinor, changeAt: saved.changeAt, nextMonthlyMinor: saved.nextMonthlyMinor, nextArrearsMinor: saved.nextArrearsMinor, reconciliation: saved.reconciliation });
      });
      return privateJson({ ok: true });
    }
    if (typeof body.amount !== "string" || body.amount.length > 20) throw new SirahError("Enter a valid amount.");
    let amount: number;
    try { amount = decimalToMinor(body.amount, order.currency); } catch { throw new SirahError("Enter a valid amount in the registration currency."); }
    if (amount > 2147483647) throw new SirahError("Amount is too large.");
    if (body.action === "fee") {
      await serializable(async (tx) => {
        await lockLedgerOrder(tx, order.id);
        await assertLedgerUnlocked(tx, order.id);
        if (await tx.sirahPaymentPlan.findUnique({ where: { orderId: order.id }, select: { id: true } })) throw new SirahError("This registration has a monthly plan. Edit its plan instead.", 409);
        const current = await tx.sirahOrder.findUniqueOrThrow({ where: { id: order.id }, select: { currency: true, totalMinor: true } });
        if (current.currency !== order.currency) throw new SirahError("Registration currency changed. Try again.", 409);
        const reduced = await getActiveFeeReduction(tx, order.id);
        if (reduced && amount !== current.totalMinor) throw new SirahError("The ledger course fee must match the reduced registration total.", 409);
        await tx.sirahOrder.update({ where: { id: order.id }, data: { ledgerFeeMinor: amount, ledgerFeeCurrency: order.currency } });
        await recordAdminAction(staff, { action: "LEDGER_FEE_SET", targetType: "sirah_order", targetId: order.id, details: { amountMinor: amount, currency: order.currency } }, tx);
      });
    } else if (body.action === "payment") {
      // An agreed monthly student with no ledger plan: a received month is
      // credited exactly as approving their in-app receipt would (one RENEWAL
      // event, paid count and dates one cycle on, no ledger row). With a plan,
      // or for any other order, the ledger row below is recorded as before.
      const inApp = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id }, select: { plan: true, method: true, terms: true, paymentPlan: { select: { id: true } } } });
      if (isInAppMonthlyOrder(inApp, !!inApp.paymentPlan)) {
        if (typeof body.reference !== "string" || !body.reference.trim()) throw new SirahError("Enter the payment's transaction reference. Nothing was recorded.");
        const credited = await creditMonthlyPayment({ orderId: order.id, reference: body.reference, receivedDate: body.date, receivedVia: body.method, amountMinor: amount, note: body.note ?? null }, actor);
        await recordAdminAction(staff, { action: "MONTHLY_PAYMENT_CREDITED", targetType: "sirah_order", targetId: order.id, details: { eventId: credited.eventId, amountMinor: credited.amountMinor, currency: credited.currency, receivedDate: body.date } });
        return privateJson({ ok: true, credited: { before: credited.before, after: credited.after } });
      }
      if (amount <= 0 || !["JAZZCASH", "BANK", "EASYPAISA", "CASH", "STRIPE", "OTHER"].includes(body.method) || typeof body.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) throw new SirahError("Check the payment details.");
      const receivedAt = new Date(`${body.date}T00:00:00.000Z`);
      if (Number.isNaN(receivedAt.getTime()) || receivedAt.toISOString().slice(0, 10) !== body.date) throw new SirahError("Enter a valid date.");
      if (body.note != null && (typeof body.note !== "string" || body.note.length > 1000)) throw new SirahError("Note is too long.");
      await serializable(async (tx) => {
        await lockLedgerOrder(tx, order.id);
        await assertLedgerUnlocked(tx, order.id);
        const current = await tx.sirahOrder.findUniqueOrThrow({ where: { id: order.id }, select: { id: true, currency: true, plan: true, method: true, terms: true, amountMinor: true, providerSubscriptionId: true, cancelledAt: true, paidCount: true, paymentState: true, enrolmentState: true } });
        if (current.currency !== order.currency) throw new SirahError("Registration currency changed. Try again.", 409);
        const plan = await freezePeriods(tx, order.id);
        const planReceipts = paysPlanByReceipt(current, !!plan);
        if (planReceipts && current.paymentState === "AWAITING_REVIEW")
          throw new SirahError("The student has a submitted receipt waiting for review. Approve or reject that receipt first, so the month is counted once. Nothing was recorded.", 409);
        // The student pays each month in the LMS and staff approve the receipt,
        // which counts the month. A ledger row as well would count it twice.
        if (!plan && paysMonthlyInApp({ plan: current.plan, method: current.method, hasTerms: current.terms !== null, hasPaymentPlan: false }))
          throw new SirahError("This student pays their monthly fee in the app. Approve their submitted receipt instead of recording the payment here, so the month is counted once. Nothing was recorded.", 409);
        let periodId: string | null = null;
        // The month this payment settles in full, which an active card
        // subscription must then not charge again. Part payments move nothing.
        let settledMonth: string | null = null;
        if (plan) {
          const period = plan.periods.find(item => item.periodMonth === body.periodMonth);
          if (!period?.id) throw new SirahError("Choose a valid current or past payment period.");
          if (amount > period.amountMinor - period.paidMinor) throw new SirahError("The payment exceeds the amount remaining for this period.", 409);
          periodId = period.id;
          if (amount === period.amountMinor - period.paidMinor) settledMonth = period.periodMonth;
          if (planReceipts && settledMonth) await clearRejectedPlanReceipt(tx, order.id, actor);
        } else if (isStripeSubscriptionId(current.providerSubscriptionId) && !current.cancelledAt) {
          if (body.periodMonth !== "NONE" && !PAID_MONTH.test(String(body.periodMonth ?? "")))
            throw new SirahError("This student has an active card subscription. Choose the month this payment covers, so the card is not charged for it as well. Nothing was recorded.");
          if (body.periodMonth !== "NONE") {
            if (amount < current.amountMinor) throw new SirahError("This is less than the monthly fee, so the card cannot skip the month. Choose \u201cNot for a monthly fee\u201d to record it without changing the card. Nothing was recorded.");
            settledMonth = body.periodMonth;
          }
        }
        const created = await tx.sirahLedgerPayment.create({ data: { orderId: order.id, amountMinor: amount, currency: order.currency, method: body.method, receivedAt, note: body.note?.trim() || null, createdBy: actor, periodId } });
        await recordAdminAction(staff, { action: "LEDGER_PAYMENT_RECORDED", targetType: "sirah_order", targetId: order.id, details: { paymentId: created.id, amountMinor: amount, currency: order.currency, method: body.method } }, tx);
        if (settledMonth) await requestStripeDeferral(tx, current, { month: settledMonth, source: `ledger:${created.id}`, actor });
      });
      return privateJson({ ok: true, cardCharge: await cardChargeMessage(order.id) });
    } else throw new SirahError("Invalid action.");
    return privateJson({ ok: true });
  } catch (error) { return sirahResponseError(error); }
}
