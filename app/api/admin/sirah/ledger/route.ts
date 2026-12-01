import { prisma } from "@/lib/prisma";
import { PERIOD_CORRECTED_ACTION } from "@/lib/sirah/plan-activation";
import { decimalToMinor } from "@/lib/sirah/catalog";
import { checkSirahOrigin, privateJson, sirahAdmin, sirahExclusionActor, sirahReadAccess, sirahResponseError } from "@/lib/sirah/http";
import { serializable } from "@/services/sirah-confirmation.service";
import { assertLedgerUnlocked, lockLedgerOrder } from "@/services/sirah-settlement.service";
import { getActiveFeeReduction } from "@/services/sirah-agreed-fee.service";
import { auditSirah, SirahError } from "@/services/sirah-registration.service";
import { sirahBillingCycle } from "@/services/sirah-billing-cycle.service";
import { freezePeriods, planSnapshot, savePaymentPlan } from "@/services/sirah-payment-plan.service";

export async function GET(request: Request) {
  try {
    const access = await sirahReadAccess(request);
    if (access.role === "COMMUNITY_LEAD") throw new SirahError("Student records are not available for this role.", 403);
    const id = new URL(request.url).searchParams.get("id") || "";
    const order = await prisma.sirahOrder.findUnique({ where: { id }, select: { currency: true, ledgerFeeMinor: true, ledgerFeeCurrency: true, settlements: { where: { status: "PENDING" }, select: { id: true, currency: true, amountMinor: true }, take: 1 }, ledgerPayments: { orderBy: { receivedAt: "desc" } }, agreement: { select: { filename: true } } } });
    if (!order) throw new SirahError("Registration not found.", 404);
    const plan = await planSnapshot(prisma, id);
    return privateJson({ ...order, cycle: plan?.cycle ?? await sirahBillingCycle(), paymentPlan: plan });
  } catch (error) { return sirahResponseError(error); }
}

export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const body = await request.json();
    const actor = (body.action === "removePayment" || body.action === "correctPeriod") ? await sirahAdmin(request) : await sirahExclusionActor(request);
    if (typeof body.id !== "string") throw new SirahError("Invalid registration.");
    const order = await prisma.sirahOrder.findUnique({ where: { id: body.id }, select: { id: true, currency: true } });
    if (!order) throw new SirahError("Registration not found.", 404);
    if (body.action === "removePayment") {
      if (typeof body.paymentId !== "string" || !body.paymentId) throw new SirahError("Choose a payment to remove.");
      await serializable(async tx => {
        await lockLedgerOrder(tx, order.id);
        await assertLedgerUnlocked(tx, order.id);
        const payment = await tx.sirahLedgerPayment.findFirst({ where: { id: body.paymentId, orderId: order.id } });
        if (!payment) throw new SirahError("Payment not found for this registration.", 404);
        await auditSirah(tx, order.id, actor, "LEDGER_PAYMENT_REMOVED", { paymentId: payment.id, amountMinor: payment.amountMinor, currency: payment.currency, method: payment.method, receivedAt: payment.receivedAt, note: payment.note, periodId: payment.periodId, createdBy: payment.createdBy });
        const removed = await tx.sirahLedgerPayment.deleteMany({ where: { id: payment.id, orderId: order.id } });
        if (removed.count !== 1) throw new SirahError("The payment changed. Please refresh and retry.", 409);
      });
      return privateJson({ ok: true });
    }
    if (body.action === "correctPeriod") {
      if (typeof body.paymentId !== "string" || typeof body.fromPeriodId !== "string" || typeof body.periodMonth !== "string" ||
          typeof body.reason !== "string" || body.reason.trim().length < 5 || body.reason.length > 1000)
        throw new SirahError("Choose a payment and period and explain the correction.");
      await serializable(async tx => {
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
      });
      return privateJson({ ok: true });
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
      });
    } else if (body.action === "payment") {
      if (amount <= 0 || !["JAZZCASH", "BANK", "CASH", "STRIPE", "OTHER"].includes(body.method) || typeof body.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) throw new SirahError("Check the payment details.");
      const receivedAt = new Date(`${body.date}T00:00:00.000Z`);
      if (Number.isNaN(receivedAt.getTime()) || receivedAt.toISOString().slice(0, 10) !== body.date) throw new SirahError("Enter a valid date.");
      if (body.note != null && (typeof body.note !== "string" || body.note.length > 1000)) throw new SirahError("Note is too long.");
      await serializable(async (tx) => {
        await lockLedgerOrder(tx, order.id);
        await assertLedgerUnlocked(tx, order.id);
        const current = await tx.sirahOrder.findUniqueOrThrow({ where: { id: order.id }, select: { currency: true } });
        if (current.currency !== order.currency) throw new SirahError("Registration currency changed. Try again.", 409);
        const plan = await freezePeriods(tx, order.id);
        let periodId: string | null = null;
        if (plan) {
          const period = plan.periods.find(item => item.periodMonth === body.periodMonth);
          if (!period?.id) throw new SirahError("Choose a valid current or past payment period.");
          if (amount > period.amountMinor - period.paidMinor) throw new SirahError("The payment exceeds the amount remaining for this period.", 409);
          periodId = period.id;
        }
        await tx.sirahLedgerPayment.create({ data: { orderId: order.id, amountMinor: amount, currency: order.currency, method: body.method, receivedAt, note: body.note?.trim() || null, createdBy: actor, periodId } });
      });
    } else throw new SirahError("Invalid action.");
    return privateJson({ ok: true });
  } catch (error) { return sirahResponseError(error); }
}
