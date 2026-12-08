import "server-only";
import type { Prisma } from "@prisma/client";
import { FIX_ACTION, dueFieldsJson, type DecemberDuePlan } from "@/lib/sirah/december-due-fix";
import { suppressSirahNotice } from "./sirah-notifications.service";
import { auditSirah } from "./sirah-registration.service";

/* Writes for scripts/sirah-fix-december-due.ts (lib/sirah/december-due-fix.ts
 * plans them). Kept here so the writes and the notice suppression are tested
 * against the real maintenance sweep (scripts/test-sirah-december-due-notify.ts). */

export const DECEMBER_DUE_ACTOR = "system:december-due-fix";
const SUPPRESS_REASON = "December-due migration run with --no-notify: students are told by WhatsApp.";

/** The payment-due notice the maintenance sweep queues for an order whose
 * nextBillingAt has passed: RENEWAL_DUE, versioned by that due date
 * (services/sirah-maintenance.service.ts). Suppressing it stops only that one
 * notice of that one order; any later month's notice is sent as usual. */
export function suppressDueNotice(tx: Prisma.TransactionClient, orderId: string, nextBillingAt: Date) {
  return suppressSirahNotice(tx, orderId, "RENEWAL_DUE", nextBillingAt.toISOString(), SUPPRESS_REASON);
}

type FixOrder = { id: string; reference: string; revision: number; paidCount: number; paidMinor: number; paymentState: string; enrolmentState: string };

/** Move one order as planned (outcome FIX) and audit it, in one transaction.
 * With notify false, also suppress the payment-due notice for the new due date. */
export async function applyDecemberDueFix(
  tx: Prisma.TransactionClient,
  o: FixOrder,
  p: Extract<DecemberDuePlan, { outcome: "FIX" }>,
  options: { notify: boolean },
) {
  const changed = await tx.sirahOrder.updateMany({
    where: { id: o.id, revision: o.revision, cycleFirstDueAt: p.before.cycleFirstDueAt, paidCount: o.paidCount },
    data: { ...p.after, revision: { increment: 1 } },
  });
  if (!changed.count) throw Error(`${o.reference} changed during the run; nothing written for it. Re-run the report.`);
  const noticesSuppressed = !options.notify && p.after.nextBillingAt ? await suppressDueNotice(tx, o.id, p.after.nextBillingAt) : 0;
  await auditSirah(tx, o.id, DECEMBER_DUE_ACTOR, FIX_ACTION, {
    reason: p.reason,
    paidCount: o.paidCount,
    paidMinor: o.paidMinor,
    paymentState: o.paymentState,
    enrolmentState: o.enrolmentState,
    before: dueFieldsJson(p.before),
    after: dueFieldsJson(p.after),
    notify: options.notify,
    noticesSuppressed,
  });
  return { noticesSuppressed };
}
