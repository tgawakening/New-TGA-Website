/* Moving a flat-agreed monthly student off their ledger plan
 * (services/sirah-standard-plan-migration.service.ts).
 *
 * Pure: from the order, its plan periods and its ledger rows, works out the
 * cohort cycle the student should be on, anchored on the day they first paid,
 * and which already-recorded months must be counted as payments. Two groups:
 *   A  added as paid by staff (paidCount 1): the first payment is already
 *      counted; every later recorded month is counted now.
 *   B  approved from the plan (paidCount 0): no month is counted yet; every
 *      recorded month is counted now, the first one starting the cycle.
 * The service uses this both for the dry run and for --apply, and checks the
 * applied result against it. */

import { afterCyclePayment, CYCLE_PAYMENTS, startCycle, validCycle, type BillingCycle } from "./billing-cycle";
import { revenueEntriesMatch, sirahOrderReceivedMoney, type RevenueEvent, type RevenueLedger } from "./course-revenue";

export const STANDARD_PLAN_RETIRED_ACTION = "STANDARD_PLAN_RETIRED";
export const STANDARD_PLAN_RESTORED_ACTION = "STANDARD_PLAN_RESTORED";
/** Payment event id for a month already recorded in the ledger. The admin-paid
 * prefix is what course revenue uses to treat the event and its ledger row as
 * one payment (lib/sirah/course-revenue.ts sirahOrderReceivedMoney). */
export const ledgerCatchUpEventId = (ledgerPaymentId: string) => `admin-paid:ledger:${ledgerPaymentId}`;

const ledgerMethod = (value: string) => (value === "BANK" ? "BANK_TRANSFER" : value);

export type MigrationGroup = "A" | "B";

/** A: added as paid (paidCount 1, not approved from the plan). B: approved
 * from the plan (paidCount 0). Anything else is not a migration case. */
export function migrationGroup(order: { paidCount: number }, planActivated: boolean): MigrationGroup | null {
  if (!planActivated && order.paidCount === 1) return "A";
  if (planActivated && order.paidCount === 0) return "B";
  return null;
}

export type MigrationOrder = {
  method: string | null;
  currency: string;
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
      group: MigrationGroup;
      /** The first payment: the cycle is anchored on its receivedAt. */
      anchorAt: Date;
      cycle: BillingCycle;
      /** Ledger rows to count now, oldest first (A: after the first; B: all). */
      catchUp: MigrationLedgerRow[];
      /** Group A: order fields once the anchor is set, before the catch-up
       * payments. Group B: null (its first catch-up payment starts the cycle). */
      anchored: { cycleBillingDay: number; cycleGraceDay: number; cycleFirstDueAt: Date; programmeEnd: Date; nextBillingAt: Date | null; accessEndsAt: Date } | null;
      /** Order fields once every recorded month is counted. */
      after: { paidCount: number; nextBillingAt: Date | null; accessEndsAt: Date; cycleFirstDueAt: Date; programmeEnd: Date; cycleBillingDay: number; cycleGraceDay: number };
    };

const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** The migration for one flat-agreed order, or why it needs staff review.
 * `agreedMinor`: the agreed monthly amount (flatAgreedMonthly), `periods`: the
 * plan's periods (planSnapshot), `firstMonth`: the plan's first period month,
 * `events`: the order's payment events, `cohort`: the cohort cycle. */
export function planStandardPlanMigration(input: {
  group: MigrationGroup;
  agreedMinor: number;
  order: MigrationOrder;
  periods: MigrationPeriod[];
  firstMonth: string;
  ledger: MigrationLedgerRow[];
  events: RevenueEvent[];
  cohort: BillingCycle;
}): MigrationPlan {
  const { group, order, periods, ledger } = input;
  const review = (reason: string) => ({ ok: false as const, reason });
  const received = input.events.filter((event) => event.kind === "FIRST" || event.kind === "RENEWAL");
  if (group === "A" && order.paidCount !== 1) return review(`paid count is ${order.paidCount}, expected 1 (the first payment)`);
  if (group === "B" && (order.paidCount !== 0 || received.length)) return review("a payment is already counted on a plan approval");
  if (!ledger.length) return review("no ledger payment");
  if (ledger.some((row) => !row.periodId)) return review("a ledger payment is not linked to a plan period");
  for (const row of ledger) {
    if (row.currency !== order.currency || row.amountMinor !== input.agreedMinor) return review(`ledger payment ${row.id} is not exactly one agreed monthly amount`);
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
  // Group A: the first recorded month must be the payment already counted
  // (added as paid writes both, on the same day, for the same amount).
  if (group === "A") {
    const first = received.find((event) => event.kind === "FIRST");
    if (!first || !first.id.startsWith("admin-paid:") || !revenueEntriesMatch(paid[0].row, first))
      return review("the first ledger month is not the payment already counted");
  }

  // Group B starts its cycle through the confirmation, on the cohort cycle.
  const own = { billingDay: order.cycleBillingDay ?? 0, graceDay: order.cycleGraceDay ?? 0 };
  const cycle = group === "A" && validCycle(own) ? own : input.cohort;
  const anchorAt = paid[0].row.receivedAt;
  const start = startCycle(anchorAt, cycle);
  const fields = { cycleBillingDay: start.cycleBillingDay, cycleGraceDay: start.cycleGraceDay, cycleFirstDueAt: start.cycleFirstDueAt, programmeEnd: start.programmeEnd };
  const one = afterCyclePayment(fields, 1)!;
  const all = afterCyclePayment(fields, count)!;
  return {
    ok: true,
    group,
    anchorAt,
    cycle,
    catchUp: (group === "A" ? paid.slice(1) : paid).map((item) => item.row),
    anchored: group === "A" ? { ...fields, nextBillingAt: one.nextBillingAt, accessEndsAt: one.graceEnd } : null,
    after: { ...fields, paidCount: count, nextBillingAt: all.nextBillingAt, accessEndsAt: all.graceEnd },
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

/** One dry-run / apply row, as far as the totals need it. */
export type MigrationTotalsRow = {
  classification: "flat" | "staff-managed" | "needs-review" | "skipped";
  applied: boolean;
  group: MigrationGroup | null;
  method: string | null;
  currency: string;
  agreedMinor: number | null;
};

/** The totals printed after the per-order lines. The "flat by" tallies count
 * flat-agreed orders only: staff-managed, review and skipped rows are counted
 * in `counts` and `byMethod`, never under a group or method of their own. */
export function migrationTotals(rows: MigrationTotalsRow[]) {
  const tally = (key: (row: MigrationTotalsRow) => string | null) =>
    rows.reduce<Record<string, number>>((totals, item) => {
      const name = key(item);
      return name === null ? totals : { ...totals, [name]: (totals[name] ?? 0) + 1 };
    }, {});
  const flat = rows.filter((item) => item.classification === "flat");
  return {
    counts: {
      flat: flat.length,
      staffManaged: rows.filter((item) => item.classification === "staff-managed").length,
      needsReview: rows.filter((item) => item.classification === "needs-review").length,
      skipped: rows.filter((item) => item.classification === "skipped").length,
      applied: rows.filter((item) => item.applied).length,
    },
    /** Flat-agreed orders by group and by method. */
    flatByGroup: tally((item) => (item.classification === "flat" ? item.group : null)),
    flatByMethod: tally((item) => (item.classification === "flat" ? item.method : null)),
    /** Every order's classification by method. */
    byMethod: tally((item) => `${item.method ?? "none"} ${item.classification}`),
    /** The sum of the flat-agreed monthly amounts, per currency. */
    agreedPerCurrency: flat.reduce<Record<string, number>>((totals, item) => ({ ...totals, [item.currency]: (totals[item.currency] ?? 0) + (item.agreedMinor ?? 0) }), {}),
  };
}
