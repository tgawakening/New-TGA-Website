/* Standard monthly students off the ledger plan: who is standard, the cohort
 * cycle anchored on the first payment, the months counted, and the dates the
 * account card shows. Pure: no database or provider is touched.
 *   npm run test:sirah-standard-monthly */
import test from "node:test";
import assert from "node:assert/strict";
import { startCycle } from "../lib/sirah/billing-cycle";
import { currentCycle, shownDueDate } from "../lib/sirah/current-cycle";
import {
  ADMIN_PAID_PRICING_VERSION,
  isStandardMonthlyFee,
  NO_BESPOKE_SIGNALS,
  standardMonthlyPlanIssue,
  type BespokeSignals,
  type StandardMonthlyInput,
} from "../lib/sirah/standard-monthly";
import { ledgerCatchUpEventId, migrationRevenue, planStandardPlanMigration, type MigrationLedgerRow, type MigrationPeriod } from "../lib/sirah/standard-plan-migration";

const pkt = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d) - 5 * 3600 * 1000);
const cohort = { billingDay: 7, graceDay: 15 };

function standard(over: { order?: Partial<StandardMonthlyInput["order"]>; plan?: Partial<StandardMonthlyInput["plan"]>; periods?: StandardMonthlyInput["periods"]; signals?: Partial<BespokeSignals> } = {}): StandardMonthlyInput {
  return {
    order: {
      plan: "MONTHLY",
      method: "BANK_TRANSFER",
      providerSubscriptionId: null,
      pricingVersion: ADMIN_PAID_PRICING_VERSION,
      countryCode: "PK",
      currency: "PKR",
      amountMinor: 350000,
      discount: null,
      refundedMinor: 0,
      cancelledAt: null,
      archivedAt: null,
      paymentState: "PAID",
      enrolmentState: "ACTIVE",
      ...over.order,
    },
    plan: { monthlyMinor: 350000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null, ...over.plan },
    periods: over.periods ?? [{ amountMinor: 350000, arrearsPartMinor: 0 }],
    signals: { ...NO_BESPOKE_SIGNALS, ...over.signals },
  };
}

test("catalogue fee: PKR 3,500 by bank transfer or JazzCash is standard; any other amount or method is not", () => {
  const pk = { countryCode: "PK", currency: "PKR" };
  assert.equal(isStandardMonthlyFee({ ...pk, method: "BANK_TRANSFER", amountMinor: 350000 }), true);
  assert.equal(isStandardMonthlyFee({ ...pk, method: "JAZZCASH", amountMinor: 350000 }), true);
  assert.equal(isStandardMonthlyFee({ ...pk, method: "BANK_TRANSFER", amountMinor: 300000 }), false);
  assert.equal(isStandardMonthlyFee({ ...pk, method: "CASH", amountMinor: 350000 }), false);
  assert.equal(isStandardMonthlyFee({ ...pk, method: "STRIPE", amountMinor: 350000 }), false);
  assert.equal(isStandardMonthlyFee({ ...pk, method: "EASYPAISA", amountMinor: 350000 }), false);
  assert.equal(isStandardMonthlyFee({ countryCode: "PK", currency: "GBP", method: "BANK_TRANSFER", amountMinor: 350000 }), false);
});

test("standard plan: the admin-added catalogue arrangement passes", () => {
  assert.equal(standardMonthlyPlanIssue(standard()), null);
  assert.equal(standardMonthlyPlanIssue(standard({ order: { method: "JAZZCASH" } })), null);
});

test("bespoke plans: every term or signal outside the standard arrangement is kept with staff", () => {
  const cases: [string, StandardMonthlyInput][] = [
    ["annual", standard({ order: { plan: "ANNUAL" } })],
    ["cash", standard({ order: { method: "CASH" } })],
    ["card subscription", standard({ order: { providerSubscriptionId: "sub_1" } })],
    ["custom link", standard({ order: { pricingVersion: "admin-custom-link-v1" } })],
    ["self-registered", standard({ order: { pricingVersion: "sirah-2026-v1" } })],
    ["discount", standard({ order: { discount: { grantId: "g" } } })],
    ["reduced fee", standard({ order: { amountMinor: 300000 }, plan: { monthlyMinor: 300000 } })],
    ["plan amount", standard({ plan: { monthlyMinor: 300000 } })],
    ["arrears part", standard({ plan: { arrearsPartMinor: 50000 } })],
    ["opening arrears", standard({ plan: { openingArrearsMinor: 50000 } })],
    ["plan change", standard({ plan: { changeAt: new Date(), nextMonthlyMinor: 300000, nextArrearsMinor: 0 } })],
    ["odd period", standard({ periods: [{ amountMinor: 350000, arrearsPartMinor: 0 }, { amountMinor: 200000, arrearsPartMinor: 0 }] })],
    ["refund", standard({ order: { refundedMinor: 350000 } })],
    ...(Object.keys(NO_BESPOKE_SIGNALS) as (keyof BespokeSignals)[]).map((signal) => [signal, standard({ signals: { [signal]: true } })] as [string, StandardMonthlyInput]),
  ];
  for (const [name, input] of cases) assert.equal(standardMonthlyPlanIssue(input)?.kind, "bespoke", name);
});

test("standard terms in the wrong state need review, not migration", () => {
  assert.equal(standardMonthlyPlanIssue(standard({ order: { paymentState: "AWAITING_REVIEW" } }))?.kind, "state");
  assert.equal(standardMonthlyPlanIssue(standard({ order: { enrolmentState: "PENDING" } }))?.kind, "state");
  assert.equal(standardMonthlyPlanIssue(standard({ order: { cancelledAt: new Date() } }))?.kind, "state");
});

test("the cycle starts from the payment date, as for a self-registered student", () => {
  assert.equal(startCycle(new Date(Date.UTC(2026, 10, 7, 12)), cohort).cycleFirstDueAt.toISOString(), pkt(2026, 12, 7).toISOString());
  // Fewer than fifteen days before the next billing day: the month after.
  assert.equal(startCycle(new Date(Date.UTC(2026, 10, 25, 12)), cohort).cycleFirstDueAt.toISOString(), pkt(2027, 1, 7).toISOString());
});

/* A standard student added by staff after paying on 7 November 2026. */
const order = { method: "BANK_TRANSFER", currency: "PKR", amountMinor: 350000, paidCount: 1, cycleBillingDay: 7, cycleGraceDay: 15 };
const nov: MigrationPeriod = { id: "p-nov", periodMonth: "2026-11", amountMinor: 350000, paidMinor: 350000 };
const dec: MigrationPeriod = { id: "p-dec", periodMonth: "2026-12", amountMinor: 350000, paidMinor: 0 };
const first: MigrationLedgerRow = { id: "l-nov", periodId: "p-nov", amountMinor: 350000, currency: "PKR", method: "BANK_TRANSFER", receivedAt: new Date(Date.UTC(2026, 10, 7, 12)) };
const second: MigrationLedgerRow = { id: "l-dec", periodId: "p-dec", amountMinor: 350000, currency: "PKR", method: "BANK", receivedAt: new Date(Date.UTC(2026, 11, 5)) };
const plan = (periods: MigrationPeriod[], ledger: MigrationLedgerRow[], over: Partial<typeof order> = {}) =>
  planStandardPlanMigration({ order: { ...order, ...over }, periods, firstMonth: "2026-11", ledger, cohort });

test("a November-only payer is re-anchored on the payment date and becomes due 7 December", () => {
  // Entered late, the order was confirmed onto 7 January; the payment date decides.
  const result = plan([nov, dec], [first]);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.anchorAt.toISOString(), first.receivedAt.toISOString());
  assert.deepEqual(result.catchUp, []);
  assert.equal(result.after.paidCount, 1);
  assert.equal(result.after.cycleFirstDueAt.toISOString(), pkt(2026, 12, 7).toISOString());
  assert.equal(result.after.nextBillingAt?.toISOString(), pkt(2026, 12, 7).toISOString());
  assert.equal(result.after.accessEndsAt.toISOString(), pkt(2026, 12, 16).toISOString());
});

test("a November and December payer counts both months and lands on 7 January with paid count 2", () => {
  const result = plan([nov, { ...dec, paidMinor: 350000 }], [first, second]);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual(result.catchUp.map((row) => row.id), ["l-dec"]);
  assert.equal(result.anchored.nextBillingAt?.toISOString(), pkt(2026, 12, 7).toISOString(), "after the anchor, before the catch-up");
  assert.equal(result.after.paidCount, 2);
  assert.equal(result.after.nextBillingAt?.toISOString(), pkt(2027, 1, 7).toISOString());
  assert.equal(result.after.accessEndsAt.toISOString(), pkt(2027, 1, 16).toISOString());
});

test("ledgers that do not map cleanly onto months need staff review", () => {
  const cases: [string, ReturnType<typeof plan>][] = [
    ["partly paid month", plan([nov, { ...dec, paidMinor: 100000 }], [first, { ...second, amountMinor: 100000 }])],
    ["unlinked payment", plan([nov, dec], [first, { ...second, periodId: null }])],
    ["other account than the order", plan([nov, { ...dec, paidMinor: 350000 }], [first, { ...second, method: "JAZZCASH" }])],
    ["two payments in one month", plan([{ ...nov, paidMinor: 700000, amountMinor: 700000 }], [first, { ...second, periodId: "p-nov" }])],
    ["gap between months", plan([nov, dec, { id: "p-jan", periodMonth: "2027-01", amountMinor: 350000, paidMinor: 350000 }], [first, { ...second, periodId: "p-jan" }])],
    ["already counted by staff", plan([nov, dec], [first], { paidCount: 2 })],
    ["no payment", plan([nov], [])],
  ];
  for (const [name, result] of cases) assert.equal(result.ok, false, name);
});

test("revenue counts each month once: the catch-up event pairs with its ledger row", () => {
  const events = [{ id: "admin-paid:first", provider: "BANK_TRANSFER", amountMinor: 350000, currency: "PKR", createdAt: first.receivedAt, kind: "FIRST" }];
  const catchUp = [{ id: ledgerCatchUpEventId("l-dec"), provider: "BANK_TRANSFER", amountMinor: 350000, currency: "PKR", createdAt: second.receivedAt, kind: "RENEWAL" }];
  const revenue = migrationRevenue(events, [first, second], catchUp);
  assert.deepEqual(revenue.before, { received: { PKR: 350000 }, ambiguous: { PKR: 350000 } });
  assert.deepEqual(revenue.after, { received: { PKR: 700000 }, ambiguous: {} });
  assert.equal(revenue.paired, true);
});

test("after migration the card date, the stored date and the early-pay date are one instant", () => {
  const result = plan([nov, dec], [first]);
  assert.ok(result.ok);
  if (!result.ok) return;
  const cycle = { cycleBillingDay: result.anchored.cycleBillingDay, cycleGraceDay: result.anchored.cycleGraceDay, cycleFirstDueAt: result.after.cycleFirstDueAt };
  const stored = result.after.nextBillingAt!;
  const shown = shownDueDate({ plan: "MONTHLY", paidCount: result.after.paidCount, cancelled: false, nextBillingAt: stored, cycle });
  assert.equal(shown?.toISOString(), stored.toISOString());
  const card = currentCycle(
    {
      id: "o1", plan: "MONTHLY", method: "BANK_TRANSFER", paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1, cancelled: false,
      hasBillingProfile: false, amountMinor: 350000, currency: "PKR", nextDueAt: shown, accessEndsAt: result.after.accessEndsAt, cycle,
      early: { hasPaymentPlan: false, bespoke: NO_BESPOKE_SIGNALS, nextBillingAt: stored, programmeEnd: result.after.programmeEnd },
    },
    pkt(2026, 12, 6),
  );
  assert.ok(card?.state === "PAID");
  if (card?.state !== "PAID") return;
  assert.equal(card.month, "November 2026");
  assert.equal(card.nextDueAt, stored.toISOString());
  assert.equal(card.earlyPay?.upcomingDueAt, stored.toISOString(), "the receipt is pinned to the stored date");
});
