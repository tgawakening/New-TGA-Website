/* Staff credit a received month for a flat agreed monthly student (no ledger
 * plan: lib/sirah/standard-monthly.ts) who paid outside the app, for example
 * by WhatsApp or a bank transfer sent outside the in-app pay window.
 *
 * It is exactly what approving the student's in-app receipt does
 * (confirmSirahPaymentInTransaction): one RENEWAL event at the agreed amount
 * (order.amountMinor), paidCount + 1, nextBillingAt and accessEndsAt one cycle
 * on, revenue counted once through the event, and no ledger row. The event id
 * comes from the transfer reference (lib/sirah/manual-payment-id.ts), so one
 * reference credits one month, once, whether by approval or by this credit.
 *
 * Used by the admin ledger route and scripts/sirah-credit-flat-month.ts. */
import "server-only";
import { refreshRegisterSheet } from "@/lib/sirah/register-sheet-refresh";
import type { Prisma, SirahOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { afterCyclePayment } from "@/lib/sirah/billing-cycle";
import { formatSirahMoney, SIRAH_MONTHS } from "@/lib/sirah/catalog";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { manualPaymentEventId } from "@/lib/sirah/manual-payment-id";
import { planReferenceAuditId } from "@/lib/sirah/plan-activation";
import { isManualMonthlyMethod, MANUAL_MONTHLY_METHODS, paysMonthlyInApp, staffManagedReason } from "@/lib/sirah/standard-monthly";
import { readStaffManagedSignals } from "./sirah-bespoke-signals.service";
import { addMonthsClamped, afterSirahPaymentConfirmed, confirmSirahPaymentInTransaction, serializable } from "./sirah-confirmation.service";
import { auditSirah, SirahError } from "./sirah-registration.service";

export const MONTHLY_CREDIT_ACTION = "MONTHLY_PAYMENT_CREDITED";
/** How staff say the money arrived (the ledger form's list). Recorded in the
 * audit only: the event keeps the order's method, as an approval does. */
export const CREDIT_RECEIVED_VIA = ["JAZZCASH", "BANK", "EASYPAISA", "CASH", "STRIPE", "OTHER"] as const;

type Db = Prisma.TransactionClient;
type CreditOrder = Pick<SirahOrder,
  "id" | "userId" | "reference" | "plan" | "method" | "currency" | "amountMinor" | "paidCount" | "paidMinor" | "refundedMinor" |
  "paymentState" | "enrolmentState" | "cancelledAt" | "archivedAt" | "programmeStart" | "programmeEnd" | "nextBillingAt" |
  "accessEndsAt" | "providerSubscriptionId" | "pricingVersion" | "cycleBillingDay" | "cycleGraceDay" | "cycleFirstDueAt"> & { terms: unknown };

export type MonthlyCreditState = { paidCount: number; paidMinor: number; nextBillingAt: string | null; accessEndsAt: string | null };
export type MonthlyCreditPreview = {
  orderId: string;
  reference: string;
  currency: string;
  /** The agreed monthly amount every credit records. */
  agreedMinor: number;
  method: string | null;
  /** Why this order cannot be credited now, or null when it can. */
  blocker: string | null;
  before: MonthlyCreditState;
  /** What one credit changes, when it can be credited. */
  after: MonthlyCreditState | null;
};

const state = (order: { paidCount: number; paidMinor: number; nextBillingAt: Date | null; accessEndsAt: Date | null }): MonthlyCreditState => ({
  paidCount: order.paidCount, paidMinor: order.paidMinor,
  nextBillingAt: order.nextBillingAt?.toISOString() ?? null, accessEndsAt: order.accessEndsAt?.toISOString() ?? null,
});

/** Whether the order is one this credit is for: monthly, manual method, locked
 * terms, no ledger plan (the student pays their months in the app). Anything
 * else keeps the ledger's existing behaviour. */
export const isInAppMonthlyOrder = (order: { plan: string; method: string | null; terms: unknown }, hasPaymentPlan: boolean) =>
  paysMonthlyInApp({ plan: order.plan, method: order.method, hasTerms: order.terms !== null, hasPaymentPlan });

/** Why one more month cannot be credited, or null. Mirrors what an in-app
 * approval would accept for a renewal, plus the flat agreed rule's
 * staff-managed signals. */
function blockerFor(order: CreditOrder, signal: string | null, now: Date) {
  if (order.cancelledAt || order.archivedAt || ["CANCELLED", "COMPLETED"].includes(order.enrolmentState))
    return "This registration is cancelled, archived or completed, so no month can be credited.";
  if (order.programmeEnd && order.programmeEnd <= now) return "The programme has ended for this registration, so no month can be credited.";
  if (["REFUNDED", "REFUND_PENDING"].includes(order.paymentState) || order.refundedMinor !== 0)
    return "This registration has a refund. Reconcile it before crediting a month.";
  if (order.providerSubscriptionId) return "This registration bills through a provider subscription, not a manual monthly payment.";
  if (!Number.isSafeInteger(order.amountMinor) || order.amountMinor <= 0) return "This registration has no agreed monthly amount.";
  if (order.paidCount < 1) return "The student's first payment has not been approved yet. Approve their registration payment instead.";
  if (order.paidCount >= SIRAH_MONTHS) return `All ${SIRAH_MONTHS} monthly payments are already recorded. Any further payment needs reconciliation.`;
  if (order.paymentState === "AWAITING_REVIEW")
    return "The student has a submitted receipt waiting for review. Approve or reject that receipt instead, so the month is counted once.";
  if (order.paymentState === "PROCESSING") return "A payment is still processing for this registration.";
  if (signal) return `This is a staff-managed arrangement (${signal}); record it with staff, not as an agreed monthly payment.`;
  return null;
}

/** The dates one more month gives: the same computation as
 * confirmSirahPaymentInTransaction for a renewal of a manual monthly order. */
function projectCredit(order: CreditOrder, now: Date): MonthlyCreditState {
  const paidCount = order.paidCount + 1;
  const start = order.programmeStart || now;
  const cycled = afterCyclePayment(order, paidCount);
  const next = paidCount < SIRAH_MONTHS ? (cycled ? cycled.nextBillingAt : addMonthsClamped(start, paidCount)) : null;
  const access = cycled ? cycled.graceEnd : addMonthsClamped(start, paidCount);
  return { paidCount, paidMinor: order.paidMinor + order.amountMinor, nextBillingAt: next?.toISOString() ?? null, accessEndsAt: access.toISOString() };
}

async function readOrder(db: Db, orderId: string) {
  const order = await db.sirahOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new SirahError("Registration not found.", 404);
  const plan = await db.sirahPaymentPlan.findUnique({ where: { orderId }, select: { id: true } });
  return { order: order as CreditOrder, hasPlan: !!plan };
}

async function previewWith(db: Db, orderId: string, now: Date): Promise<MonthlyCreditPreview & { order: CreditOrder; hasPlan: boolean }> {
  const { order, hasPlan } = await readOrder(db, orderId);
  const base = { order, hasPlan, orderId: order.id, reference: order.reference, currency: order.currency, agreedMinor: order.amountMinor, method: order.method, before: state(order) };
  if (hasPlan) return { ...base, blocker: "This student is on a monthly ledger plan. Record the payment against a plan period instead.", after: null };
  if (!isInAppMonthlyOrder(order, false) || !isManualMonthlyMethod(order.method))
    return { ...base, blocker: "This is not an agreed monthly registration paid by bank transfer, JazzCash or EasyPaisa.", after: null };
  const blocker = blockerFor(order, staffManagedReason(await readStaffManagedSignals(db, order)), now);
  return { ...base, blocker, after: blocker ? null : projectCredit(order, now) };
}

/** What crediting one month would do, without changing anything. */
export async function previewMonthlyCredit(orderId: string, now = new Date()): Promise<MonthlyCreditPreview> {
  const { orderId: id, reference, currency, agreedMinor, method, blocker, before, after } = await previewWith(prisma, orderId, now);
  return { orderId: id, reference, currency, agreedMinor, method, blocker, before, after };
}

export type MonthlyCreditInput = {
  orderId: string;
  /** The transfer's own transaction reference. One reference credits once. */
  reference: string;
  /** YYYY-MM-DD, when the money was received (Pakistan calendar date). */
  receivedDate: string;
  /** How the money arrived (audit only). Defaults to the order's method. */
  receivedVia?: string;
  /** If given, the amount staff entered: it must be the agreed amount. */
  amountMinor?: number;
  note?: string | null;
};

function parseInput(input: MonthlyCreditInput, now: Date) {
  const reference = input.reference?.trim() ?? "";
  if (reference.length < 3 || reference.length > 100) throw new SirahError("Enter the payment's transaction reference (3 to 100 characters).");
  if (/^TGA-REVIEW-/i.test(reference)) throw new SirahError("Enter the transfer's own transaction reference, not an internal review reference.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receivedDate || "")) throw new SirahError("Enter the date the payment was received.");
  const receivedAt = new Date(`${input.receivedDate}T12:00:00.000Z`);
  if (Number.isNaN(receivedAt.getTime()) || receivedAt.toISOString().slice(0, 10) !== input.receivedDate) throw new SirahError("Enter a valid date.");
  if (input.receivedDate > pakistanCalendarDate(now)) throw new SirahError("The payment date cannot be in the future.");
  if (input.receivedVia !== undefined && !(CREDIT_RECEIVED_VIA as readonly string[]).includes(input.receivedVia)) throw new SirahError("Choose how the payment was received.");
  if (input.note != null && (typeof input.note !== "string" || input.note.length > 1000)) throw new SirahError("Note is too long.");
  return { reference, receivedAt, note: input.note?.trim() || null };
}

/** Refuse a reference already used to credit or approve any manual payment. */
export async function assertReferenceUnused(db: Db, reference: string) {
  for (const method of MANUAL_MONTHLY_METHODS) {
    const id = manualPaymentEventId(method, reference);
    const seen = await db.sirahPaymentEvent.findUnique({ where: { id }, select: { orderId: true } });
    const planUse = await db.sirahAudit.findUnique({ where: { id: planReferenceAuditId(id) }, select: { orderId: true } });
    const used = seen ?? planUse;
    if (used) {
      const other = await db.sirahOrder.findUnique({ where: { id: used.orderId }, select: { reference: true } });
      throw new SirahError(
        `Transaction reference "${reference}" has already been used to record a payment${other ? ` on registration ${other.reference}` : ""}. Nothing was recorded. If this is a different transfer, enter its own reference.`,
        409,
      );
    }
  }
}

/** Credit one received month. Refuses (nothing recorded) whenever the order
 * is not an in-app agreed monthly order, cannot be credited now, the amount
 * is not the agreed amount, or the reference was used before. */
export async function creditMonthlyPayment(input: MonthlyCreditInput, actor: string, now = new Date()) {
  const { reference, receivedAt, note } = parseInput(input, now);
  const result = await serializable(async (tx) => {
    await tx.$queryRaw`SELECT id FROM SirahOrder WHERE id = ${input.orderId} FOR UPDATE`;
    const preview = await previewWith(tx, input.orderId, now);
    if (preview.blocker || !preview.after) throw new SirahError(`${preview.blocker ?? "This month cannot be credited."} Nothing was recorded.`, 409);
    const { order } = preview;
    if (input.amountMinor !== undefined && input.amountMinor !== order.amountMinor)
      throw new SirahError(`The agreed monthly amount for this student is ${formatSirahMoney(order.amountMinor, order.currency)}. Credit the agreed amount; a different amount needs staff reconciliation. Nothing was recorded.`, 409);
    await assertReferenceUnused(tx, reference);
    const method = order.method as (typeof MANUAL_MONTHLY_METHODS)[number];
    const eventId = manualPaymentEventId(method, reference);
    const receivedVia = input.receivedVia ?? (method === "BANK_TRANSFER" ? "BANK" : method);
    const confirmed = await confirmSirahPaymentInTransaction(tx, {
      eventId, orderId: order.id, provider: method, amountMinor: order.amountMinor, currency: order.currency, actor, receivedAt,
      note: `${note || "Staff credited a monthly payment received outside the app."} Reference source: admin-entered transfer reference. Reference: ${reference}`,
    });
    if (confirmed.duplicate) throw new SirahError(`Transaction reference "${reference}" has already been recorded. Nothing was recorded.`, 409);
    const updated = await tx.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
    const after = state(updated);
    await auditSirah(tx, order.id, actor, MONTHLY_CREDIT_ACTION, {
      eventId, reference, receivedDate: input.receivedDate, receivedVia, amountMinor: order.amountMinor, currency: order.currency,
      note, before: preview.before, after,
    });
    return { duplicate: false, eventId, before: preview.before, after, amountMinor: order.amountMinor, currency: order.currency };
  });
  // After commit; not awaited, so the credit's result never depends on the sheet.
  if (!result.duplicate) refreshRegisterSheet();
  return afterSirahPaymentConfirmed(input.orderId, result);
}
