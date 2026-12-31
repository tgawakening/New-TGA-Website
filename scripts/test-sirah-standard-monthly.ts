/* Flat agreed monthly students: who qualifies (any steady agreed amount, by
 * bank transfer, JazzCash or EasyPaisa), the cohort cycle anchored on the first
 * payment when they move off a ledger plan, the months counted, and the dates
 * the account card shows. Pure: no database or provider is touched.
 *   npm run test:sirah-standard-monthly */
import test from "node:test";
import assert from "node:assert/strict";
import { startCycle } from "../lib/sirah/billing-cycle";
import { sirahOrderReceivedMoney } from "../lib/sirah/course-revenue";
import { currentCycle, shownDueDate } from "../lib/sirah/current-cycle";
import {
  flatAgreedAtRegistration,
  flatAgreedMonthly,
  isFlatAgreedMonthly,
  MANUAL_MONTHLY_METHODS,
  NO_STAFF_SIGNALS,
  paysMonthlyInApp,
  type FlatAgreedInput,
  type FlatAgreedLedgerPlan,
  type StaffManagedSignals,
} from "../lib/sirah/standard-monthly";
import {
  ledgerCatchUpEventId,
  migrationGroup,
  migrationRevenue,
  migrationTotals,
  planStandardPlanMigration,
  type MigrationGroup,
  type MigrationLedgerRow,
  type MigrationOrder,
  type MigrationPeriod,
} from "../lib/sirah/standard-plan-migration";

const pkt = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d) - 5 * 3600 * 1000);
const cohort = { billingDay: 7, graceDay: 15 };
const AMOUNTS = [350000, 300000, 225000, 200000, 100000];

function input(
  amountMinor: number,
  over: { order?: Partial<FlatAgreedInput["order"]>; plan?: Partial<FlatAgreedLedgerPlan> | null; ledger?: { amountMinor: number }[]; lastPaymentMinor?: number | null; signals?: Partial<StaffManagedSignals> } = {},
): FlatAgreedInput {
  return {
    order: {
      plan: "MONTHLY",
      method: "BANK_TRANSFER",
      providerSubscriptionId: null,
      amountMinor,
      refundedMinor: 0,
      cancelledAt: null,
      archivedAt: null,
      paymentState: "PAID",
      enrolmentState: "ACTIVE",
      ...over.order,
    },
    ledgerPlan:
      over.plan === null
        ? null
        : {
            monthlyMinor: amountMinor,
            arrearsPartMinor: 0,
            openingArrearsMinor: 0,
            changeAt: null,
            nextMonthlyMinor: null,
            nextArrearsMinor: null,
            periods: [{ amountMinor, arrearsPartMinor: 0 }, { amountMinor, arrearsPartMinor: 0 }],
            ...over.plan,
          },
    ledger: over.ledger ?? [{ amountMinor }],
    lastPaymentMinor: over.lastPaymentMinor === undefined ? amountMinor : over.lastPaymentMinor,
    signals: { ...NO_STAFF_SIGNALS, ...over.signals },
  };
}

test("any steady agreed amount qualifies on bank transfer, JazzCash and EasyPaisa, with or without a plan", () => {
  assert.deepEqual([...MANUAL_MONTHLY_METHODS], ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]);
  for (const method of MANUAL_MONTHLY_METHODS)
    for (const amount of AMOUNTS) {
      assert.deepEqual(flatAgreedMonthly(input(amount, { order: { method } })), { ok: true, agreedMinor: amount, source: "plan" }, `${method} ${amount} plan`);
      assert.deepEqual(flatAgreedMonthly(input(amount, { order: { method }, plan: null })), { ok: true, agreedMinor: amount, source: "order" }, `${method} ${amount} order`);
    }
});

test("with a plan the agreed amount is the plan's, even where the order still holds another fee", () => {
  // Plan-activated self-registration: catalogue fee on the order, 2,000 agreed.
  assert.deepEqual(flatAgreedMonthly({ ...input(200000), order: { ...input(200000).order, amountMinor: 350000 } }), { ok: true, agreedMinor: 200000, source: "plan" });
});

test("cash, other and card, arrears and scheduled changes are staff-managed", () => {
  const cases: [string, FlatAgreedInput][] = [
    ["cash", input(350000, { order: { method: "CASH" } })],
    ["other", input(350000, { order: { method: "OTHER" } })],
    ["stripe", input(350000, { order: { method: "STRIPE" } })],
    ["paypal", input(350000, { order: { method: "PAYPAL" } })],
    ["annual", input(350000, { order: { plan: "ANNUAL" } })],
    ["provider subscription", input(350000, { order: { providerSubscriptionId: "sub_1" } })],
    ["arrears part", input(200000, { plan: { arrearsPartMinor: 50000 } })],
    ["opening arrears", input(200000, { plan: { openingArrearsMinor: 50000 } })],
    ["changeAt", input(200000, { plan: { changeAt: new Date() } })],
    ["nextMonthlyMinor", input(200000, { plan: { nextMonthlyMinor: 300000 } })],
    ["nextArrearsMinor", input(200000, { plan: { nextArrearsMinor: 10000 } })],
  ];
  for (const [name, value] of cases) {
    const result = flatAgreedMonthly(value);
    assert.ok(!result.ok && result.kind === "staff", name);
  }
});

test("scholarship, an active sponsor and a pending settlement stay with staff", () => {
  for (const signal of Object.keys(NO_STAFF_SIGNALS) as (keyof StaffManagedSignals)[]) {
    for (const plan of [undefined, null] as const) {
      const result = flatAgreedMonthly(input(225000, { plan, signals: { [signal]: true } }));
      assert.ok(!result.ok && result.kind === "staff", `${signal} ${plan === null ? "no plan" : "plan"}`);
    }
  }
});

test("uneven periods, a ledger row off the agreed amount, a refund or a different last payment need review", () => {
  const cases: [string, FlatAgreedInput][] = [
    ["uneven periods", input(200000, { plan: { periods: [{ amountMinor: 200000, arrearsPartMinor: 0 }, { amountMinor: 250000, arrearsPartMinor: 0 }] } })],
    ["arrears inside a period", input(200000, { plan: { periods: [{ amountMinor: 200000, arrearsPartMinor: 10000 }] } })],
    ["ledger row off the agreed amount", input(200000, { ledger: [{ amountMinor: 200000 }, { amountMinor: 150000 }] })],
    ["refund", input(200000, { order: { refundedMinor: 200000 } })],
    ["last payment differs (no plan)", input(200000, { plan: null, lastPaymentMinor: 350000 })],
    ["no payment (no plan)", input(200000, { plan: null, lastPaymentMinor: null })],
    ["no amount", input(0, { plan: null, lastPaymentMinor: 0 })],
  ];
  for (const [name, value] of cases) {
    const result = flatAgreedMonthly(value);
    assert.ok(!result.ok && result.kind === "review", name);
  }
});

test("a flat agreed student who is not paid and active right now is not moved", () => {
  for (const order of [{ paymentState: "AWAITING_REVIEW" }, { enrolmentState: "PENDING" }, { cancelledAt: new Date() }, { archivedAt: new Date() }]) {
    const result = flatAgreedMonthly(input(200000, { order }));
    assert.ok(!result.ok && result.kind === "state", JSON.stringify(order));
  }
  assert.equal(isFlatAgreedMonthly(input(200000)), true);
});

test("admin add: a manual method at any amount starts flat; cash, other, card and annual do not", () => {
  for (const method of MANUAL_MONTHLY_METHODS)
    for (const amountMinor of AMOUNTS) assert.equal(flatAgreedAtRegistration({ plan: "MONTHLY", method, amountMinor }), true, `${method} ${amountMinor}`);
  for (const method of ["CASH", "OTHER", "STRIPE"]) assert.equal(flatAgreedAtRegistration({ plan: "MONTHLY", method, amountMinor: 350000 }), false, method);
  assert.equal(flatAgreedAtRegistration({ plan: "ANNUAL", method: "EASYPAISA", amountMinor: 2400000 }), false);
  assert.equal(flatAgreedAtRegistration({ plan: "MONTHLY", method: "EASYPAISA", amountMinor: 0 }), false);
});

test("who pays in the app: monthly, manual method, locked terms, no ledger plan", () => {
  const base = { plan: "MONTHLY", method: "EASYPAISA", hasTerms: true, hasPaymentPlan: false };
  assert.equal(paysMonthlyInApp(base), true);
  assert.equal(paysMonthlyInApp({ ...base, hasPaymentPlan: true }), false);
  assert.equal(paysMonthlyInApp({ ...base, hasTerms: false }), false);
  assert.equal(paysMonthlyInApp({ ...base, method: "CASH" }), false);
  assert.equal(paysMonthlyInApp({ ...base, plan: "ANNUAL" }), false);
});

test("the cycle starts from the payment date, as for a self-registered student", () => {
  assert.equal(startCycle(new Date(Date.UTC(2026, 10, 7, 12)), cohort).cycleFirstDueAt.toISOString(), pkt(2026, 12, 7).toISOString());
  // Late in the month: still the next month's billing day, no free month.
  assert.equal(startCycle(new Date(Date.UTC(2026, 10, 25, 12)), cohort).cycleFirstDueAt.toISOString(), pkt(2026, 12, 7).toISOString());
  assert.equal(startCycle(new Date(Date.UTC(2026, 11, 6, 12)), cohort).cycleFirstDueAt.toISOString(), pkt(2027, 1, 7).toISOString());
});

test("migration groups: added as paid (A) and approved from the plan (B)", () => {
  assert.equal(migrationGroup({ paidCount: 1 }, false), "A");
  assert.equal(migrationGroup({ paidCount: 0 }, true), "B");
  assert.equal(migrationGroup({ paidCount: 2 }, false), null);
  assert.equal(migrationGroup({ paidCount: 0 }, false), null);
  assert.equal(migrationGroup({ paidCount: 1 }, true), null);
});

/* Group A: added by staff after paying on 7 November 2026 (3,500). */
const order: MigrationOrder = { method: "BANK_TRANSFER", currency: "PKR", paidCount: 1, cycleBillingDay: 7, cycleGraceDay: 15 };
const nov: MigrationPeriod = { id: "p-nov", periodMonth: "2026-11", amountMinor: 350000, paidMinor: 350000 };
const dec: MigrationPeriod = { id: "p-dec", periodMonth: "2026-12", amountMinor: 350000, paidMinor: 0 };
const first: MigrationLedgerRow = { id: "l-nov", periodId: "p-nov", amountMinor: 350000, currency: "PKR", method: "BANK_TRANSFER", receivedAt: new Date(Date.UTC(2026, 10, 7, 12)) };
const second: MigrationLedgerRow = { id: "l-dec", periodId: "p-dec", amountMinor: 350000, currency: "PKR", method: "BANK", receivedAt: new Date(Date.UTC(2026, 11, 5)) };
const firstEvent = { id: "admin-paid:first", provider: "BANK_TRANSFER", amountMinor: 350000, currency: "PKR", createdAt: first.receivedAt, kind: "FIRST" };
const plan = (periods: MigrationPeriod[], ledger: MigrationLedgerRow[], over: Partial<MigrationOrder> = {}, group: MigrationGroup = "A", events = [firstEvent], agreedMinor = 350000) =>
  planStandardPlanMigration({ group, agreedMinor, order: { ...order, ...over }, periods, firstMonth: "2026-11", ledger, events, cohort });

test("group A: a November-only payer is re-anchored on the payment date and becomes due 7 December", () => {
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

test("group A: a November and December payer counts both months and lands on 7 January with paid count 2", () => {
  const result = plan([nov, { ...dec, paidMinor: 350000 }], [first, second]);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual(result.catchUp.map((row) => row.id), ["l-dec"]);
  assert.equal(result.anchored?.nextBillingAt?.toISOString(), pkt(2026, 12, 7).toISOString(), "after the anchor, before the catch-up");
  assert.equal(result.after.paidCount, 2);
  assert.equal(result.after.nextBillingAt?.toISOString(), pkt(2027, 1, 7).toISOString());
  assert.equal(result.after.accessEndsAt.toISOString(), pkt(2027, 1, 16).toISOString());
});

test("group A: an EasyPaisa student at an agreed 2,250 with no cycle yet joins the cohort cycle", () => {
  const row = (id: string, periodId: string, receivedAt: Date) => ({ id, periodId, amountMinor: 225000, currency: "PKR", method: "EASYPAISA", receivedAt });
  const periods = [{ ...nov, amountMinor: 225000, paidMinor: 225000 }, { ...dec, amountMinor: 225000, paidMinor: 225000 }];
  const event = { ...firstEvent, provider: "EASYPAISA", amountMinor: 225000 };
  const result = plan(periods, [row("e-nov", "p-nov", first.receivedAt), row("e-dec", "p-dec", second.receivedAt)], { method: "EASYPAISA", cycleBillingDay: null, cycleGraceDay: null }, "A", [event], 225000);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.after.paidCount, 2);
  assert.equal(result.after.cycleBillingDay, 7);
  assert.equal(result.after.nextBillingAt?.toISOString(), pkt(2027, 1, 7).toISOString());
});

/* Group B: self-registered, approved from a plan at an agreed 2,000; paid
 * November (7 Nov) and December (5 Dec) in the ledger, nothing counted yet. */
const agreed = 200000;
const bNov: MigrationPeriod = { ...nov, amountMinor: agreed, paidMinor: agreed };
const bDec: MigrationPeriod = { ...dec, amountMinor: agreed, paidMinor: agreed };
const bFirst: MigrationLedgerRow = { ...first, amountMinor: agreed, method: "JAZZCASH" };
const bSecond: MigrationLedgerRow = { ...second, amountMinor: agreed, method: "JAZZCASH" };
const planB = (periods: MigrationPeriod[], ledger: MigrationLedgerRow[], events: typeof firstEvent[] = [], amount = agreed) =>
  plan(periods, ledger, { method: "JAZZCASH", paidCount: 0, cycleBillingDay: null, cycleGraceDay: null }, "B", events, amount);

test("group B: counts every recorded month from the first, at the plan's amount, and lands on 7 January", () => {
  const result = planB([bNov, bDec], [bFirst, bSecond]);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.group, "B");
  assert.deepEqual(result.catchUp.map((row) => row.id), ["l-nov", "l-dec"], "the first month is counted too");
  assert.equal(result.anchored, null, "the first counted month starts the cycle");
  assert.equal(result.anchorAt.toISOString(), bFirst.receivedAt.toISOString());
  assert.equal(result.after.paidCount, 2);
  assert.equal(result.after.cycleFirstDueAt.toISOString(), pkt(2026, 12, 7).toISOString());
  assert.equal(result.after.nextBillingAt?.toISOString(), pkt(2027, 1, 7).toISOString());
});

test("group B: uneven months, an amount off the agreed one or an already-counted payment need review", () => {
  const cases: [string, ReturnType<typeof plan>][] = [
    ["row off the agreed amount", planB([bNov, { ...bDec, amountMinor: 250000, paidMinor: 250000 }], [bFirst, { ...bSecond, amountMinor: 250000 }])],
    ["payment already counted", planB([bNov, bDec], [bFirst, bSecond], [{ ...firstEvent, amountMinor: agreed }])],
    ["wrong agreed amount", planB([bNov, bDec], [bFirst, bSecond], [], 350000)],
  ];
  for (const [name, result] of cases) assert.equal(result.ok, false, name);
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
    ["first month is not the counted payment", plan([nov, dec], [first], {}, "A", [{ ...firstEvent, id: "manual:BANK_TRANSFER:x" }])],
  ];
  for (const [name, result] of cases) assert.equal(result.ok, false, name);
});

test("revenue counts each month once: the catch-up event pairs with its ledger row", () => {
  const catchUp = [{ id: ledgerCatchUpEventId("l-dec"), provider: "BANK_TRANSFER", amountMinor: 350000, currency: "PKR", createdAt: second.receivedAt, kind: "RENEWAL" }];
  const revenue = migrationRevenue([firstEvent], [first, second], catchUp);
  assert.deepEqual(revenue.before, { received: { PKR: 350000 }, ambiguous: { PKR: 350000 } });
  assert.deepEqual(revenue.after, { received: { PKR: 700000 }, ambiguous: {} });
  assert.equal(revenue.paired, true);
});

test("group B revenue is unchanged: the ledger months become events, each still counted once", () => {
  const catchUp = [bFirst, bSecond].map((row) => ({ id: ledgerCatchUpEventId(row.id), provider: "JAZZCASH", amountMinor: agreed, currency: "PKR", createdAt: row.receivedAt, kind: "RENEWAL" }));
  const revenue = migrationRevenue([], [bFirst, bSecond], catchUp);
  assert.deepEqual(revenue.before, { received: { PKR: 400000 }, ambiguous: {} });
  assert.deepEqual(revenue.after, { received: { PKR: 400000 }, ambiguous: {} });
  assert.equal(revenue.paired, true);
});

test("a migrated month stays paired with its own ledger row when the next payment lands the day after it", () => {
  // The calendar case: a month paid on 1 January (Pakistan), the next paid in the LMS hours later, same amount and method.
  const row = (id: string, at: string) => ({ id, method: "EASYPAISA", amountMinor: 200000, currency: "PKR", receivedAt: new Date(at) });
  const paid = (id: string, at: string) => ({ id, provider: "EASYPAISA", amountMinor: 200000, currency: "PKR", createdAt: new Date(at), kind: "RENEWAL" });
  const rows = [row("l-1", "2026-12-05T12:00:00Z"), row("l-2", "2026-12-31T19:00:00Z")];
  const counted = rows.map((item) => paid(ledgerCatchUpEventId(item.id), item.receivedAt.toISOString()));
  const inApp = paid("manual:in-app", "2026-12-31T21:31:00Z");
  const totals = (events: typeof counted, ledger = rows) => {
    const money = sirahOrderReceivedMoney(events, ledger);
    return [money.received.reduce((sum, item) => sum + item.amountMinor, 0), money.ambiguous.map((item) => item.id)];
  };
  assert.deepEqual(totals([...counted, inApp]), [600000, []]);
  // Without a link nothing proves which payment a row is: still left for review.
  assert.deepEqual(totals([...counted, inApp], [...rows, row("l-3", "2026-12-31T20:00:00Z")]), [600000, ["l-3"]]);
  assert.deepEqual(totals([counted[0], { ...counted[1], id: "admin-paid:other" }, inApp]), [600000, ["l-2"]]);
  // A row edited since no longer agrees with its event.
  assert.deepEqual(totals([...counted, inApp], [rows[0], { ...rows[1], amountMinor: 150000 }]), [600000, ["l-2"]]);
});

test("after migration the card date, the stored date and the early-pay date are one instant, at every agreed amount", () => {
  for (const amountMinor of AMOUNTS) {
    const result = plan([nov, dec], [first]);
    assert.ok(result.ok);
    if (!result.ok) return;
    const cycle = { cycleBillingDay: result.after.cycleBillingDay, cycleGraceDay: result.after.cycleGraceDay, cycleFirstDueAt: result.after.cycleFirstDueAt };
    const stored = result.after.nextBillingAt!;
    const shown = shownDueDate({ plan: "MONTHLY", paidCount: result.after.paidCount, cancelled: false, nextBillingAt: stored, cycle });
    assert.equal(shown?.toISOString(), stored.toISOString());
    const card = currentCycle(
      {
        id: "o1", plan: "MONTHLY", method: "EASYPAISA", paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1, cancelled: false,
        hasBillingProfile: false, hasTerms: true, amountMinor, currency: "PKR", nextDueAt: shown, accessEndsAt: result.after.accessEndsAt, cycle,
        early: { hasPaymentPlan: false, refundedMinor: 0, archived: false, lastPaymentMinor: amountMinor, signals: NO_STAFF_SIGNALS, nextBillingAt: stored, programmeEnd: result.after.programmeEnd },
      },
      pkt(2026, 12, 6),
    );
    assert.ok(card?.state === "PAID");
    if (card?.state !== "PAID") return;
    assert.equal(card.month, "November 2026");
    assert.equal(card.nextDueAt, stored.toISOString());
    assert.equal(card.earlyPay?.upcomingDueAt, stored.toISOString(), `the receipt is pinned to the stored date (${amountMinor})`);
  }
});

test("dry-run totals: the flat-by-group and flat-by-method tallies count flat-agreed orders only", () => {
  // The workflow fixture: two group A and one group B flat-agreed orders, and
  // two staff-managed ones (arrears, active sponsor) that are left alone.
  const row = (classification: "flat" | "staff-managed", group: "A" | "B" | null, method: string, agreedMinor: number | null) =>
    ({ classification, applied: false, group, method, currency: "PKR", agreedMinor });
  const totals = migrationTotals([
    row("flat", "A", "BANK_TRANSFER", 350000),
    row("flat", "A", "EASYPAISA", 300000),
    row("flat", "B", "JAZZCASH", 200000),
    row("staff-managed", null, "BANK_TRANSFER", null),
    row("staff-managed", "A", "BANK_TRANSFER", 350000),
  ]);
  assert.deepEqual(totals.counts, { flat: 3, staffManaged: 2, needsReview: 0, skipped: 0, applied: 0 });
  assert.deepEqual(totals.flatByGroup, { A: 2, B: 1 }, "no 'none' bucket for staff-managed orders");
  assert.deepEqual(totals.flatByMethod, { BANK_TRANSFER: 1, EASYPAISA: 1, JAZZCASH: 1 });
  assert.deepEqual(totals.byMethod, { "BANK_TRANSFER flat": 1, "EASYPAISA flat": 1, "JAZZCASH flat": 1, "BANK_TRANSFER staff-managed": 2 });
  assert.deepEqual(totals.agreedPerCurrency, { PKR: 850000 }, "staff-managed amounts are not summed");
});

test("the EasyPaisa account card: its own holder and number, shown only once configured and verified", async (t) => {
  const { manualAccounts } = await import("../lib/sirah/config");
  const keys = ["SIRAH_MANUAL_ACCOUNTS_VERIFIED", "SIRAH_EASYPAISA_VERIFIED", "SIRAH_EASYPAISA_HOLDER", "SIRAH_EASYPAISA_ACCOUNT", "SIRAH_BANK_TRANSFER_VERIFIED", "SIRAH_JAZZCASH_VERIFIED"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => { for (const key of keys) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; });
  for (const key of keys) delete process.env[key];
  process.env.SIRAH_MANUAL_ACCOUNTS_VERIFIED = "true";
  const methods = () => manualAccounts().map((account) => account.method);
  assert.deepEqual(methods(), ["BANK_TRANSFER", "JAZZCASH"], "no EasyPaisa account on record: no card");
  process.env.SIRAH_EASYPAISA_HOLDER = "Synthetic Holder";
  assert.deepEqual(methods(), ["BANK_TRANSFER", "JAZZCASH"], "a holder without a number is not a card");
  process.env.SIRAH_EASYPAISA_ACCOUNT = "03000000000";
  const easypaisa = manualAccounts().find((account) => account.method === "EASYPAISA");
  assert.deepEqual(easypaisa, { method: "EASYPAISA", service: "EasyPaisa", holder: "Synthetic Holder", account: "03000000000", iban: null });
  process.env.SIRAH_EASYPAISA_VERIFIED = "false";
  assert.deepEqual(methods(), ["BANK_TRANSFER", "JAZZCASH"], "its own verification switch can hold it back");
  process.env.SIRAH_MANUAL_ACCOUNTS_VERIFIED = "false";
  process.env.SIRAH_EASYPAISA_VERIFIED = "true";
  assert.deepEqual(methods(), ["EASYPAISA"], "...or approve it on its own, like JazzCash");
});

test("staff recovery of an unsubmitted first payment covers EasyPaisa like bank transfer and JazzCash", async () => {
  const { canRecoverSirahManualPayment } = await import("../lib/sirah/manual-review");
  const order = { countryCode: "PK", currency: "PKR", paymentState: "UNPAID", enrolmentState: "PENDING", paidCount: 0, paidMinor: 0, cancelledAt: null };
  for (const method of MANUAL_MONTHLY_METHODS) assert.equal(canRecoverSirahManualPayment({ ...order, method }), true, method);
  for (const method of ["CASH", "STRIPE"]) assert.equal(canRecoverSirahManualPayment({ ...order, method }), false, method);
});
