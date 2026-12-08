/* One-off correction: November 2026 joiners owe December.
 *
 * Under the old first-renewal rule (a 15-day minimum first period), a manual
 * monthly student who joined late in November 2026 had the first renewal set
 * to 7 January 2027, so December was free. The rule now makes the first
 * renewal the billing day of the next calendar month
 * (firstRenewalAfterPayment, lib/sirah/billing-cycle.ts). This plans the
 * matching change for those existing orders: the first due date moves to
 * 7 December 2026 and the dates that follow from it (programme end, next
 * billing date, access end) are recomputed from the unchanged paid count.
 *
 * Pure: the runner (scripts/sirah-fix-december-due.ts) reads the facts and
 * writes the plan. paidCount and paidMinor are never changed. */

import { afterCyclePayment, cycleProgrammeEnd, firstRenewalAfterPayment, graceEndFor, orderCycle } from "./billing-cycle";
import { isManualMonthlyMethod, staffManagedReason, type StaffManagedSignals } from "./standard-monthly";

const pk = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d) - 5 * 3600 * 1000);

/** The first due date the old rule gave late-November joiners. */
export const OLD_FIRST_DUE = pk(2027, 1, 7);
/** What the corrected rule gives every November joiner. */
export const NEW_FIRST_DUE = pk(2026, 12, 7);
/** November 2026 in Pakistan time: [start, end). */
export const JOINED_FROM = pk(2026, 11, 1);
export const JOINED_BEFORE = pk(2026, 12, 1);

/** Audit actions written by the runner. */
export const FIX_ACTION = "FIRST_DUE_NEXT_MONTH_FIXED";
export const RESTORE_ACTION = "FIRST_DUE_NEXT_MONTH_RESTORED";

export type DecemberDueOrder = {
  plan: string;
  method: string | null;
  providerSubscriptionId: string | null;
  createdAt: Date;
  /** The first payment's date (the cycle's anchor); createdAt when unset. */
  programmeStart: Date | null;
  cycleBillingDay: number | null;
  cycleGraceDay: number | null;
  cycleFirstDueAt: Date | null;
  programmeEnd: Date | null;
  nextBillingAt: Date | null;
  accessEndsAt: Date | null;
  paidCount: number;
  paidMinor: number;
  refundedMinor: number;
  amountMinor: number;
  paymentState: string;
  enrolmentState: string;
  cancelledAt: Date | null;
  archivedAt: Date | null;
  excludedAt: Date | null;
  hasLedgerPlan: boolean;
  /** Sum of the order's SirahLedgerPayment amounts in the order's currency. */
  ledgerTotalMinor: number;
  signals: StaffManagedSignals;
};

/** The fields the fix writes (and a restore puts back). */
export type DueFields = {
  cycleFirstDueAt: Date | null;
  programmeEnd: Date | null;
  nextBillingAt: Date | null;
  accessEndsAt: Date | null;
};

export type DecemberDuePlan =
  | { outcome: "FIX"; reason: string; before: DueFields; after: DueFields }
  | { outcome: "DONE" | "SKIP"; reason: string; before: DueFields; after: null };

const fieldsOf = (o: DecemberDueOrder): DueFields => ({
  cycleFirstDueAt: o.cycleFirstDueAt,
  programmeEnd: o.programmeEnd,
  nextBillingAt: o.nextBillingAt,
  accessEndsAt: o.accessEndsAt,
});

const same = (a: Date | null, b: Date) => a?.getTime() === b.getTime();

/** Whether `at` falls in November 2026, Pakistan time. */
export const joinedInNovember = (at: Date) => at >= JOINED_FROM && at < JOINED_BEFORE;

export function planDecemberDue(o: DecemberDueOrder): DecemberDuePlan {
  const before = fieldsOf(o);
  const skip = (reason: string) => ({ outcome: "SKIP" as const, reason, before, after: null });
  if (o.plan !== "MONTHLY") return skip("not a monthly plan");
  if (o.providerSubscriptionId) return skip("card subscription (provider charges on its own date)");
  if (!isManualMonthlyMethod(o.method)) return skip(`method ${o.method ?? "none"}`);
  if (o.cancelledAt || o.enrolmentState === "CANCELLED") return skip("cancelled");
  if (o.archivedAt) return skip("archived");
  if (o.excludedAt) return skip("excluded (test record)");
  const signal = staffManagedReason(o.signals);
  if (signal) return skip(signal);
  if (!joinedInNovember(o.createdAt)) return skip("did not join in November 2026");
  const cycle = orderCycle(o);
  if (!cycle) return skip("not on the cohort cycle");
  // Already moved by an earlier run: nothing more to do (idempotent).
  if (same(o.cycleFirstDueAt, NEW_FIRST_DUE)) return { outcome: "DONE", reason: "first due already 7 December 2026", before, after: null };
  if (!same(o.cycleFirstDueAt, OLD_FIRST_DUE)) return skip("first due is not 7 January 2027");
  if (o.hasLedgerPlan) return skip("on a ledger plan (its periods decide what is owed)");
  if (o.paidCount < 1) return skip("no payment counted yet");
  if (o.paidCount >= 2) return skip(`${o.paidCount} payments already counted`);
  if (o.ledgerTotalMinor >= 2 * o.amountMinor) return skip("ledger already covers two or more months");
  if (o.paidMinor - o.refundedMinor >= 2 * o.amountMinor) return skip("payments recorded already cover two or more months");
  if (o.refundedMinor !== 0) return skip("refund recorded");
  const anchor = o.programmeStart ?? o.createdAt;
  const firstDue = firstRenewalAfterPayment(anchor, cycle);
  if (!same(firstDue, NEW_FIRST_DUE)) return skip("first payment not made in November 2026");
  const programmeEnd = cycleProgrammeEnd(firstDue, cycle);
  const fields = { cycleBillingDay: cycle.billingDay, cycleGraceDay: cycle.graceDay, cycleFirstDueAt: firstDue, programmeEnd };
  const state = afterCyclePayment(fields, o.paidCount)!;
  return {
    outcome: "FIX",
    reason: "November joiner: December is owed",
    before,
    after: { cycleFirstDueAt: firstDue, programmeEnd, nextBillingAt: state.nextBillingAt, accessEndsAt: state.graceEnd },
  };
}

/** The order's payment state once the maintenance sweep has seen the new
 * dates at `now`: a due date that has passed makes a PAID order UNPAID, with
 * access through the grace day (services/sirah-maintenance.service.ts). */
export function stateAfterSweep(o: Pick<DecemberDueOrder, "paymentState" | "cycleBillingDay" | "cycleGraceDay">, after: DueFields, now: Date) {
  if (o.paymentState !== "PAID" || !after.nextBillingAt || after.nextBillingAt > now) return { paymentState: o.paymentState, accessEndsAt: after.accessEndsAt };
  const cycle = { billingDay: o.cycleBillingDay!, graceDay: o.cycleGraceDay! };
  const graceEnd = graceEndFor(after.nextBillingAt, cycle);
  const end = after.accessEndsAt && after.accessEndsAt < graceEnd ? after.accessEndsAt : graceEnd;
  return { paymentState: "UNPAID", accessEndsAt: end };
}

/** Serialise / parse the audit's date fields. */
export const dueFieldsJson = (f: DueFields) => {
  const s = (v: Date | null) => (v ? v.toISOString() : null);
  return { cycleFirstDueAt: s(f.cycleFirstDueAt), programmeEnd: s(f.programmeEnd), nextBillingAt: s(f.nextBillingAt), accessEndsAt: s(f.accessEndsAt) };
};
export const dueFieldsFromJson = (j: Record<string, unknown>): DueFields => {
  const d = (v: unknown) => (typeof v === "string" ? new Date(v) : null);
  return { cycleFirstDueAt: d(j.cycleFirstDueAt), programmeEnd: d(j.programmeEnd), nextBillingAt: d(j.nextBillingAt), accessEndsAt: d(j.accessEndsAt) };
};
