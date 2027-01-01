/* A receipt from a student on a staff payment plan (ledger periods). It lands
 * in the admin panel like every other receipt; approving it records the money
 * in the ledger against the month it was sent for, exactly as staff recording
 * it by hand does: one ledger payment, no payment event, paidCount unchanged.
 * Used by submitSirahEvidence and the admin APPROVE action. */
import "server-only";
import type { Prisma } from "@prisma/client";
import { formatSirahMoney } from "@/lib/sirah/catalog";
import { ledgerMonthLabel, planPeriodToPay, planReceiptHorizon } from "@/lib/sirah/current-cycle";
import { paysPlanByReceipt, planReferenceAuditId } from "@/lib/sirah/plan-activation";
import type { ManualMonthlyMethod } from "@/lib/sirah/standard-monthly";
import { assertReferenceUnused } from "./sirah-monthly-credit.service";
import { serializable } from "./sirah-confirmation.service";
import { queueSirahNotice } from "./sirah-notifications.service";
import { freezePeriods, planSnapshot } from "./sirah-payment-plan.service";
import { auditSirah, jsonValue, SirahError } from "./sirah-registration.service";
import { assertLedgerUnlocked, lockLedgerOrder } from "./sirah-settlement.service";
import { requestStripeDeferral } from "./sirah-stripe-deferral.service";

export const PLAN_RECEIPT_APPROVED_ACTION = "PLAN_RECEIPT_APPROVED";

type Db = Prisma.TransactionClient;
export type PlanMonthDue = { periodMonth: string; label: string; dueAt: Date; dueMinor: number };

/** The plan month a receipt sent now pays: the oldest one owed, else the next
 * one once it is close enough to pay early. Null when nothing is payable. */
export async function planMonthToPay(db: Db, order: { id: string; programmeEnd: Date | null }, now: Date): Promise<PlanMonthDue | null> {
  const period = planPeriodToPay((await planSnapshot(db, order.id, planReceiptHorizon(now)))?.periods ?? [], now, order.programmeEnd);
  return period && { periodMonth: period.periodMonth, label: ledgerMonthLabel(period.periodMonth), dueAt: period.dueAt, dueMinor: period.amountMinor - period.paidMinor };
}

/** The receipt under review: when it was sent and the plan month it is for
 * (none on a receipt sent before plans took receipts). */
async function receiptUnderReview(db: Db, orderId: string) {
  const row = await db.sirahAudit.findFirst({
    where: { orderId, action: "EVIDENCE_SUBMITTED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, detail: true },
  });
  const periodMonth = (row?.detail as { periodMonth?: unknown } | null)?.periodMonth;
  return { sentAt: row?.createdAt ?? null, periodMonth: typeof periodMonth === "string" ? periodMonth : null };
}

/** What approving the receipt under review records, for the admin form. */
export async function planReceiptForReview(db: Db, order: { id: string; programmeEnd: Date | null }, now: Date) {
  const { periodMonth } = await receiptUnderReview(db, order.id);
  if (!periodMonth) return planMonthToPay(db, order, now);
  const snapshot = await planSnapshot(db, order.id, planReceiptHorizon(now));
  const period = snapshot?.periods.find((item) => item.periodMonth === periodMonth);
  return period ? { periodMonth, label: ledgerMonthLabel(periodMonth), dueAt: period.dueAt, dueMinor: Math.max(0, period.amountMinor - period.paidMinor) } : null;
}

/** Record an approved receipt against its plan month. Nothing is recorded
 * unless the order, its revision and the month are all still as reviewed. */
export async function approvePlanReceipt(input: {
  orderId: string;
  revision: number;
  method: ManualMonthlyMethod;
  /** What staff verified; null records the whole amount due for the month. */
  amountMinor: number | null;
  currency: string;
  reference: string;
  eventId: string;
  actor: string;
  note: string | null;
}, now = new Date()) {
  return serializable(async (tx) => {
    await lockLedgerOrder(tx, input.orderId);
    await assertLedgerUnlocked(tx, input.orderId);
    const order = await tx.sirahOrder.findUniqueOrThrow({ where: { id: input.orderId } });
    if (order.revision !== input.revision || order.archivedAt || order.currency !== input.currency || order.method !== input.method ||
        order.paymentState !== "AWAITING_REVIEW" || !paysPlanByReceipt(order, true))
      throw new SirahError("This registration changed or has no receipt waiting for approval. Reload and review it. Nothing was recorded.", 409);
    const { sentAt } = await receiptUnderReview(tx, order.id);
    const due = await planReceiptForReview(tx, order, now);
    // Recorded by hand after the student sent it: approving too would count it twice.
    if (!due || due.dueMinor <= 0 || (sentAt && await tx.sirahLedgerPayment.findFirst({ where: { orderId: order.id, createdAt: { gt: sentAt } }, select: { id: true } })))
      throw new SirahError("This payment looks already recorded in the payment plan, so approving the receipt would count it twice. Check the plan; if it is there, reject the receipt with a note saying so. Nothing was recorded.", 409);
    const amountMinor = input.amountMinor ?? due.dueMinor;
    if (amountMinor <= 0 || amountMinor > due.dueMinor)
      throw new SirahError(`${due.label} has ${formatSirahMoney(due.dueMinor, order.currency)} left to pay. Enter that amount or less; record anything extra against its own month in the payment plan. Nothing was recorded.`, 409);
    await assertReferenceUnused(tx, input.reference);
    const plan = await freezePeriods(tx, order.id, planReceiptHorizon(now));
    const period = plan?.periods.find((item) => item.periodMonth === due.periodMonth);
    if (!period?.id) throw new SirahError("The payment plan changed. Reload and review it. Nothing was recorded.", 409);
    const payment = await tx.sirahLedgerPayment.create({ data: {
      orderId: order.id, periodId: period.id, amountMinor, currency: order.currency, method: input.method === "BANK_TRANSFER" ? "BANK" : input.method,
      receivedAt: now, note: `${input.note || "Student's receipt approved."} Reference: ${input.reference}`, createdBy: input.actor,
    } });
    // Its id claims the transfer reference, so one reference records one payment.
    await tx.sirahAudit.create({ data: {
      id: planReferenceAuditId(input.eventId), orderId: order.id, actor: input.actor, action: PLAN_RECEIPT_APPROVED_ACTION,
      detail: jsonValue({ paymentId: payment.id, periodId: period.id, periodMonth: due.periodMonth, reference: input.reference, method: input.method, currency: order.currency, amountMinor, fundsConfirmed: true }),
    } });
    await tx.sirahOrder.update({ where: { id: order.id }, data: {
      paymentState: "PAID", ...(order.enrolmentState === "PENDING" ? { enrolmentState: "ACTIVE" as const } : {}), revision: { increment: 1 },
    } });
    if (amountMinor === due.dueMinor)
      await requestStripeDeferral(tx, order, { month: due.periodMonth, source: `ledger:${payment.id}`, actor: input.actor });
    await queueSirahNotice(tx, order.id, "RENEWED", `ledger:${payment.id}`, `${formatSirahMoney(amountMinor, order.currency)} received for ${due.label}.`);
    return { duplicate: false };
  });
}

/** Staff recorded the month by hand after turning down its receipt: the
 * "last receipt not accepted" state is over. */
export async function clearRejectedPlanReceipt(tx: Db, orderId: string, actor: string) {
  const cleared = await tx.sirahOrder.updateMany({ where: { id: orderId, paymentState: "REJECTED" }, data: { paymentState: "PAID", revision: { increment: 1 } } });
  if (cleared.count) await auditSirah(tx, orderId, actor, "PLAN_RECEIPT_REJECTION_CLEARED", {});
}
