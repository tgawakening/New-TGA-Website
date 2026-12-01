import "server-only";
import type { Prisma } from "@prisma/client";
import { activeFeeReduction } from "@/lib/sirah/agreed-fee";
import { auditSirah, SirahError } from "./sirah-registration.service";

export const FEE_CHANGE_ACTIONS = ["AGREED_FEE_REDUCED", "AGREED_FEE_CLEARED"];

export async function getActiveFeeReduction(db: Pick<Prisma.TransactionClient, "sirahAudit">, orderId: string) {
  const events = await db.sirahAudit.findMany({
    where: { orderId, action: { in: FEE_CHANGE_ACTIONS } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { action: true, detail: true },
  });
  return activeFeeReduction(events);
}

/** The caller holds the order lock in a serializable transaction. */
export async function clearAgreedFee(tx: Prisma.TransactionClient, orderId: string, revision: number, actor: string, reason: string) {
  const note = reason.trim();
  if (!note || note.length > 500) throw new SirahError("Enter a reason of up to 500 characters.");
  const current = await tx.sirahOrder.findUniqueOrThrow({ where: { id: orderId }, include: { paymentPlan: { select: { id: true } } } });
  if (current.revision !== revision) throw new SirahError("Another admin or student changed this record. Reload first.", 409);
  const reduction = await getActiveFeeReduction(tx, orderId);
  if (!reduction) throw new SirahError("This registration has no active reduced fee.", 409);
  const detail = reduction.detail as { oldAmountMinor?: unknown; oldTotalMinor?: unknown; oldLedgerFeeMinor?: unknown; oldLedgerFeeCurrency?: unknown; currency?: unknown } | null;
  const amount = detail?.oldAmountMinor, total = detail?.oldTotalMinor;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0 || typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || detail?.currency !== current.currency)
    throw new SirahError("The previous fee cannot be safely restored from the audit history. Reconcile this registration manually.", 409);
  // With a monthly plan the plan is the fee, so a stored ledger fee is stale. A
  // one-off course gets its recorded fee back, or the standard fee when none was
  // recorded (reductions made before the old ledger fee was audited). A monthly
  // registration still without a plan never gets an invented 12-month fee.
  const recorded = typeof detail.oldLedgerFeeMinor === "number" && detail.oldLedgerFeeCurrency === current.currency ? detail.oldLedgerFeeMinor : null;
  const ledgerFeeMinor = current.paymentPlan ? null : recorded ?? (current.plan === "MONTHLY" ? null : total);
  const ledgerFeeCurrency = ledgerFeeMinor === null ? null : current.currency;
  await tx.sirahOrder.update({ where: { id: orderId }, data: { amountMinor: amount, totalMinor: total, ledgerFeeMinor, ledgerFeeCurrency, revision: { increment: 1 } } });
  await auditSirah(tx, orderId, actor, "AGREED_FEE_CLEARED", { previousAmountMinor: current.amountMinor, previousTotalMinor: current.totalMinor, restoredAmountMinor: amount, restoredTotalMinor: total, previousLedgerFeeMinor: current.ledgerFeeMinor, previousLedgerFeeCurrency: current.ledgerFeeCurrency, restoredLedgerFeeMinor: ledgerFeeMinor, currency: current.currency, reason: note });
  return { cleared: true };
}
