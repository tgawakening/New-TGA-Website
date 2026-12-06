/* Moving a standard monthly student off their ledger plan
 * (services/sirah-standard-plan-migration.service.ts).
 *
 * Pure: from the order, its plan periods and its ledger rows, works out the
 * cohort cycle the student should be on, anchored on the day they first paid,
 * and which already-recorded months must be counted as payments. The service
 * uses this both for the dry run and for --apply, and checks the applied
 * result against it. */

import { afterCyclePayment, CYCLE_PAYMENTS, startCycle, validCycle, type BillingCycle } from "./billing-cycle";
import { revenueEntriesMatch, sirahOrderReceivedMoney, type RevenueEvent, type RevenueLedger } from "./course-revenue";

export const STANDARD_PLAN_RETIRED_ACTION = "STANDARD_PLAN_RETIRED";
export const STANDARD_PLAN_RESTORED_ACTION = "STANDARD_PLAN_RESTORED";
/** Payment event id for a month already recorded in the ledger. The admin-paid
 * prefix is what course revenue uses to treat the event and its ledger row as
 * one payment (lib/sirah/course-revenue.ts sirahOrderReceivedMoney). */
export const ledgerCatchUpEventId = (ledgerPaymentId: string) => `admin-paid:ledger:${ledgerPaymentId}`;

const ledgerMethod = (value: string) => (value === "BANK" ? "BANK_TRANSFER" : value);

export type MigrationOrder = {
  method: string | null;
  currency: string;
  amountMinor: number;
  paidCount: number;
  cycleBillingDay: number | null;
  cycleGraceDay: number | null;
};
export type MigrationPeriod = { id: string | null; periodMonth: string; amountMinor: number; paidMinor: number };
export type MigrationLedgerRow = { id: string; periodId: string | null; amountMinor: number; currency: string; method: string; receivedAt: Date };

export type MigrationPlan =
  | { ok: false; reason: string }
  | {
      ok: true;
      /** The first payment: the cycle is anchored on its receivedAt. */
      anchorAt: Date;
      cycle: BillingCycle;
      /** Ledger rows for the paid months after the first, oldest first. */
      catchUp: MigrationLedgerRow[];
      /** Order fields once the anchor is set, before the catch-up payments. */
      anchored: { cycleBillingDay: number; cycleGraceDay: number; cycleFirstDueAt: Date; programmeEnd: Date; nextBillingAt: Date | null; accessEndsAt: Date };
      /** Order fields once every recorded month is counted. */
      after: { paidCount: number; nextBillingAt: Date | null; accessEndsAt: Date; cycleFirstDueAt: Date; programmeEnd: Date };
    };

const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** The migration for one standard order, or why it needs staff review.
 * `periods`: the plan's periods (planSnapshot), `firstMonth`: the plan's first
 * period month, `cohort`: the cohort cycle, used when the order has none. */
export function planStandardPlanMigration(input: {
  order: MigrationOrder;
  periods: MigrationPeriod[];
  firstMonth: string;
  ledger: MigrationLedgerRow[];
  cohort: BillingCycle;
}): MigrationPlan {
  const { order, periods, ledger } = input;
  const review = (reason: string) => ({ ok: false as const, reason });
  if (order.paidCount !== 1) return review(`paid count is ${order.paidCount}, expected 1 (the first payment)`);
  if (!ledger.length) return review("no ledger payment");
  if (ledger.some((row) => !row.periodId)) return review("a ledger payment is not linked to a plan period");
  for (const row of ledger) {
    if (row.currency !== order.currency || row.amountMinor !== order.amountMinor) return review(`ledger payment ${row.id} is not exactly one monthly fee`);
    if (ledgerMethod(row.method) !== order.method) return review(`ledger payment ${row.id} was by ${row.method}, the order is ${order.method}`);
  }
  const byPeriod = new Map<string, MigrationLedgerRow[]>();
  for (const row of ledger) byPeriod.set(row.periodId!, [...(byPeriod.get(row.periodId!) ?? []), row]);
  const paid: { period: MigrationPeriod; row: MigrationLedgerRow }[] = [];
  for (const period of periods) {
    const rows = period.id ? byPeriod.get(period.id) ?? [] : [];
    if (period.paidMinor > 0 && period.paidMinor < period.amountMinor) return review(`period ${period.periodMonth} is partly paid`);
    if (rows.length > 1) return review(`period ${period.periodMonth} has more than one payment`);
    if (rows.length === 1) {
      if (period.paidMinor !== period.amountMinor) return review(`period ${period.periodMonth} does not match its payment`);
      paid.push({ period, row: rows[0] });
    }
  }
  if (paid.length !== ledger.length) return review("a ledger payment is linked to a period outside the plan");
  paid.sort((a, b) => a.period.periodMonth.localeCompare(b.period.periodMonth));
  let expected = input.firstMonth;
  for (const item of paid) {
    if (item.period.periodMonth !== expected) return review(`paid months are not consecutive from ${input.firstMonth} (found ${item.period.periodMonth})`);
    expected = nextMonth(expected);
  }
  const count = paid.length;
  if (count >= CYCLE_PAYMENTS) return review("all twelve months are already paid");

  const own = { billingDay: order.cycleBillingDay ?? 0, graceDay: order.cycleGraceDay ?? 0 };
  const cycle = validCycle(own) ? own : input.cohort;
  const anchorAt = paid[0].row.receivedAt;
  const start = startCycle(anchorAt, cycle);
  const fields = { cycleBillingDay: start.cycleBillingDay, cycleGraceDay: start.cycleGraceDay, cycleFirstDueAt: start.cycleFirstDueAt, programmeEnd: start.programmeEnd };
  const one = afterCyclePayment(fields, 1)!;
  const all = afterCyclePayment(fields, count)!;
  return {
    ok: true,
    anchorAt,
    cycle,
    catchUp: paid.slice(1).map((item) => item.row),
    anchored: { ...fields, nextBillingAt: one.nextBillingAt, accessEndsAt: one.graceEnd },
    after: { paidCount: count, nextBillingAt: all.nextBillingAt, accessEndsAt: all.graceEnd, cycleFirstDueAt: start.cycleFirstDueAt, programmeEnd: start.programmeEnd },
  };
}

/** Received and review-pending money for one order, before and after its
 * catch-up events exist (the same rule course revenue uses). */
export function migrationRevenue(events: RevenueEvent[], ledger: RevenueLedger[], catchUp: RevenueEvent[]) {
  const sum = (items: { currency: string; amountMinor: number }[]) =>
    items.reduce<Record<string, number>>((totals, item) => ({ ...totals, [item.currency]: (totals[item.currency] ?? 0) + item.amountMinor }), {});
  const before = sirahOrderReceivedMoney(events, ledger);
  const after = sirahOrderReceivedMoney([...events, ...catchUp], ledger);
  return {
    before: { received: sum(before.received), ambiguous: sum(before.ambiguous) },
    after: { received: sum(after.received), ambiguous: sum(after.ambiguous) },
    /** Every catch-up event pairs with exactly its own ledger row. */
    paired: catchUp.every((event) => ledger.filter((entry) => revenueEntriesMatch(entry, event)).length === 1),
  };
}
