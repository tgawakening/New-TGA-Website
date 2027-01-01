/* "Pay this month": which cycle a monthly Sīrah order owes now.
 * Pure: no database or provider is touched.
 *   npm run test:sirah-current-cycle */
import test from "node:test";
import assert from "node:assert/strict";
import { dueAfterPayments } from "../lib/sirah/billing-cycle";
import { currentCycle, displayedDueDate, earlyPayEligible, EARLY_PAY_WINDOW_DAYS, type CurrentCycleInput, type EarlyPayInput } from "../lib/sirah/current-cycle";
import { NO_STAFF_SIGNALS, type StaffManagedSignals } from "../lib/sirah/standard-monthly";

const pkt = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d) - 5 * 3600 * 1000);
const cycle = { cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: pkt(2026, 12, 7) };

function order(over: Partial<CurrentCycleInput> = {}): CurrentCycleInput {
  const paidCount = over.paidCount ?? 1;
  return {
    id: "o1",
    plan: "MONTHLY",
    method: "BANK_TRANSFER",
    paymentState: "PAID",
    enrolmentState: "ACTIVE",
    paidCount,
    cancelled: false,
    hasBillingProfile: false,
    hasTerms: true,
    amountMinor: 350000,
    currency: "PKR",
    nextDueAt: dueAfterPayments(cycle, paidCount),
    accessEndsAt: null,
    cycle,
    ...over,
  };
}
const now = pkt(2026, 12, 10);

test("paid manual cycle: Paid for the month, next due date, no payment offered", () => {
  const r = currentCycle(order({ paidCount: 2, nextDueAt: dueAfterPayments(cycle, 2) }), now);
  assert.equal(r?.state, "PAID");
  if (r?.state !== "PAID") return;
  assert.equal(r.month, "December 2026");
  assert.equal(r.nextDueAt, pkt(2027, 1, 7).toISOString());
  assert.equal(r.autoCharge, false);
});

/* The PAID card shows the stored next billing date and the month before it,
 * even when the order's first due date was stored a cycle late. */
function paidCard(paidCount: number, nextBillingAt: Date, firstDue: Date, at: Date, over: Partial<CurrentCycleInput> = {}) {
  const c = { ...cycle, cycleFirstDueAt: firstDue };
  const nextDueAt = displayedDueDate({ plan: "MONTHLY", paymentState: "PAID", paidCount, cancelled: false, nextBillingAt, cycle: c });
  const r = currentCycle(order({ method: "STRIPE", hasBillingProfile: true, paidCount, cycle: c, nextDueAt, ...over }), at);
  assert.ok(r?.state === "PAID");
  // "Next renewal" and the "Next due" tile show displayedDueDate itself.
  assert.equal(r.nextDueAt, nextDueAt?.toISOString());
  return r;
}

test("paid card: joined 30 Nov, two payments, next charge 7 January reads December, not January", () => {
  const r = paidCard(2, new Date("2027-01-06T19:00:00.000Z"), pkt(2027, 1, 7), pkt(2026, 12, 27));
  assert.equal(r.month, "December 2026");
  assert.equal(r.nextDueAt, pkt(2027, 1, 7).toISOString());
  assert.equal(r.autoCharge, true);
});

test("paid card: one payment shows that month, next charge on the following 7th", () => {
  for (const firstDue of [pkt(2027, 1, 7), pkt(2027, 2, 7)]) {
    const r = paidCard(1, pkt(2027, 1, 7), firstDue, pkt(2026, 12, 27));
    assert.equal(r.month, "December 2026");
    assert.equal(r.nextDueAt, pkt(2027, 1, 7).toISOString());
  }
});

test("paid card: paid through December on a correct anchor is unchanged", () => {
  const r = paidCard(2, pkt(2027, 1, 7), pkt(2026, 12, 7), pkt(2026, 12, 27));
  assert.equal(r.month, "December 2026");
  assert.equal(r.nextDueAt, pkt(2027, 1, 7).toISOString());
});

test("paid card: a next billing date already past never shows a future month as paid", () => {
  const r = paidCard(2, pkt(2026, 12, 7), pkt(2027, 1, 7), pkt(2026, 12, 27));
  assert.equal(r.month, "November 2026");
  assert.equal(r.nextDueAt, pkt(2026, 12, 7).toISOString());
});

test("a stored date moved on by a failed card renewal does not change the month owed", () => {
  for (const paymentState of ["FAILED", "UNPAID", "REJECTED", "AWAITING_REVIEW"])
    assert.deepEqual(displayedDueDate({ plan: "MONTHLY", paymentState, paidCount: 1, cancelled: false, nextBillingAt: pkt(2027, 1, 7), cycle }), dec7, paymentState);
  // All twelve payments made: no next date, whatever is stored.
  assert.equal(displayedDueDate({ plan: "MONTHLY", paymentState: "PAID", paidCount: 12, cancelled: false, nextBillingAt: pkt(2027, 1, 7), cycle }), null);
  const nextDueAt = displayedDueDate({ plan: "MONTHLY", paymentState: "FAILED", paidCount: 1, cancelled: false, nextBillingAt: pkt(2027, 1, 7), cycle });
  const r = currentCycle(order({ method: "STRIPE", hasBillingProfile: true, paymentState: "FAILED", nextDueAt }), now);
  assert.ok(r?.state === "DUE" && r.month === "December 2026");
});

test("marked paid from an earlier month: the current month is due, through payment support", () => {
  for (const nextDueAt of [null, pkt(2027, 1, 7)]) {
    const r = currentCycle(order({ paymentState: "PAID", nextDueAt, owedSince: pkt(2026, 12, 7) }), now);
    assert.ok(r?.state === "DUE" && r.month === "December 2026" && r.route === "SUPPORT" && r.dueAt === pkt(2026, 12, 7).toISOString());
  }
  assert.equal(currentCycle(order({ paymentState: "PAID", nextDueAt: pkt(2027, 1, 7), owedSince: null }), now)?.state, "PAID");
});

test("unpaid manual cycle is due by receipt, with the order's own amount", () => {
  const r = currentCycle(order({ paymentState: "UNPAID" }), now);
  assert.equal(r?.state, "DUE");
  if (r?.state !== "DUE") return;
  assert.equal(r.route, "MANUAL");
  assert.equal(r.month, "December 2026");
  assert.equal(r.amountMinor, 350000);
  assert.equal(r.dueAt, pkt(2026, 12, 7).toISOString());
  assert.equal(r.graceEndsAt, pkt(2026, 12, 16).toISOString());
});

test("receipt under review: pending verification, never due again", () => {
  assert.equal(currentCycle(order({ paymentState: "AWAITING_REVIEW" }), now)?.state, "PENDING_VERIFICATION");
});

test("rejected receipt is due again", () => {
  const r = currentCycle(order({ paymentState: "REJECTED" }), now);
  assert.ok(r?.state === "DUE" && r.rejected && r.route === "MANUAL");
});

test("card on a subscription: auto-charge date, never a pay-now", () => {
  const r = currentCycle(order({ method: "STRIPE", hasBillingProfile: true }), now);
  assert.ok(r?.state === "PAID" && r.autoCharge);
});

test("failed card renewal: update card on the same subscription, no new charge", () => {
  const r = currentCycle(order({ method: "STRIPE", hasBillingProfile: true, paymentState: "FAILED" }), now);
  assert.ok(r?.state === "DUE" && r.route === "CARD_UPDATE");
});

test("card without a subscription is never offered a card payment here", () => {
  const r = currentCycle(order({ method: "STRIPE", hasBillingProfile: false, paymentState: "UNPAID" }), now);
  assert.ok(r?.state === "DUE" && r.route === "SUPPORT");
});

test("never paid, cancelled, completed or refunded: nothing here", () => {
  assert.equal(currentCycle(order({ paidCount: 0, paymentState: "UNPAID", enrolmentState: "PENDING" }), now), null);
  assert.equal(currentCycle(order({ cancelled: true }), now), null);
  assert.equal(currentCycle(order({ enrolmentState: "COMPLETED" }), now), null);
  assert.equal(currentCycle(order({ paymentState: "REFUNDED" }), now), null);
});

test("annual plan paid in full; twelfth payment completes the programme", () => {
  assert.equal(currentCycle(order({ plan: "ANNUAL" }), now)?.state, "PAID_IN_FULL");
  assert.equal(currentCycle(order({ paidCount: 12, nextDueAt: null }), now)?.state, "PROGRAMME_PAID");
});

test("ledger plan: an owed period takes a receipt for what is left of it, a paid one does not", () => {
  const owed = currentCycle(
    order({ ledger: [{ periodMonth: "2026-12", dueAt: new Date(Date.UTC(2026, 11, 7)), amountMinor: 350000, paidMinor: 100000 }] }),
    now,
  );
  assert.ok(owed?.state === "DUE" && owed.route === "MANUAL" && owed.amountMinor === 250000);
  const paid = currentCycle(
    order({ ledger: [{ periodMonth: "2026-12", dueAt: new Date(Date.UTC(2026, 11, 7)), amountMinor: 350000, paidMinor: 350000 }] }),
    now,
  );
  assert.ok(paid?.state === "PAID" && paid.month === "December 2026");
});

/* Early payment: a paid manual student may send the next cycle's receipt
 * from EARLY_PAY_WINDOW_DAYS before it is due (earlyPayEligible). */
const dec7 = pkt(2026, 12, 7); // next due after one payment (cycleFirstDueAt)
function early(over: Partial<EarlyPayInput> = {}): EarlyPayInput {
  return {
    plan: "MONTHLY",
    method: "JAZZCASH",
    paymentState: "PAID",
    enrolmentState: "ACTIVE",
    paidCount: 1,
    cancelled: false,
    hasBillingProfile: false,
    hasPaymentPlan: false,
    amountMinor: 350000,
    refundedMinor: 0,
    archived: false,
    lastPaymentMinor: 350000,
    signals: NO_STAFF_SIGNALS,
    nextBillingAt: dec7,
    programmeEnd: null,
    cycle,
    ...over,
  };
}
const withEarly = (over: Partial<CurrentCycleInput> = {}, e: Partial<EarlyPayInput> = {}) =>
  order({
    method: "JAZZCASH",
    early: { hasPaymentPlan: false, refundedMinor: 0, archived: false, lastPaymentMinor: 350000, signals: NO_STAFF_SIGNALS, nextBillingAt: dec7, programmeEnd: null, ...e },
    ...over,
  });

test("early pay: manual student inside the window is offered the month the card shows", () => {
  const today = pkt(2026, 12, 6);
  assert.deepEqual(earlyPayEligible(early(), today), { upcomingMonth: "December 2026", upcomingDueAt: dec7.toISOString() });
  assert.ok(earlyPayEligible(early({ method: "BANK_TRANSFER" }), today));
  const r = currentCycle(withEarly(), today);
  assert.ok(r?.state === "PAID" && r.month === "November 2026" && r.nextDueAt === dec7.toISOString());
  if (r?.state !== "PAID") return;
  assert.deepEqual(r.earlyPay, { upcomingMonth: "December 2026", upcomingDueAt: dec7.toISOString() });
  // The window edge is inclusive.
  assert.ok(earlyPayEligible(early(), new Date(dec7.getTime() - EARLY_PAY_WINDOW_DAYS * 86_400_000)));
});

test("early pay: not offered more than the window ahead, nor a cycle beyond the shown one", () => {
  assert.equal(earlyPayEligible(early(), new Date(dec7.getTime() - EARLY_PAY_WINDOW_DAYS * 86_400_000 - 1)), null);
  assert.equal(earlyPayEligible(early(), pkt(2026, 11, 20)), null);
  const r = currentCycle(withEarly(), pkt(2026, 11, 20));
  assert.ok(r?.state === "PAID" && r.earlyPay === null);
  // Stored date drifted from the cycle the card shows: never offered.
  assert.equal(earlyPayEligible(early({ nextBillingAt: pkt(2026, 12, 8) }), pkt(2026, 12, 6)), null);
  // Just paid December early: January is a month away, so nothing more is offered.
  const jan7 = pkt(2027, 1, 7);
  assert.equal(earlyPayEligible(early({ paidCount: 2, nextBillingAt: jan7 }), pkt(2026, 12, 6)), null);
  // The twelfth payment was the last one.
  assert.equal(earlyPayEligible(early({ paidCount: 12 }), pkt(2026, 12, 6)), null);
});

test("early pay: Stripe, PayPal and any provider subscription are never offered a manual payment", () => {
  const today = pkt(2026, 12, 6);
  assert.equal(earlyPayEligible(early({ method: "STRIPE" }), today), null);
  assert.equal(earlyPayEligible(early({ method: "PAYPAL" }), today), null);
  assert.equal(earlyPayEligible(early({ method: "STRIPE", hasBillingProfile: true }), today), null);
  assert.equal(earlyPayEligible(early({ hasBillingProfile: true }), today), null);
  assert.equal(earlyPayEligible(early({ method: null }), today), null);
  const card = currentCycle(withEarly({ method: "STRIPE", hasBillingProfile: true }), today);
  assert.ok(card?.state === "PAID" && card.autoCharge && card.earlyPay === null);
  const paypal = currentCycle(withEarly({ method: "PAYPAL", hasBillingProfile: true }), today);
  assert.ok(paypal?.state === "PAID" && paypal.autoCharge && paypal.earlyPay === null);
});

test("early pay: a ledger plan offers its own next month, not the order's", () => {
  const today = pkt(2026, 12, 6);
  assert.equal(earlyPayEligible(early({ hasPaymentPlan: true }), today), null);
  const ledger = currentCycle(
    withEarly(
      { ledger: [{ periodMonth: "2026-11", dueAt: new Date(Date.UTC(2026, 10, 7)), amountMinor: 350000, paidMinor: 350000 }] },
      { hasPaymentPlan: true },
    ),
    today,
  );
  assert.ok(ledger?.state === "PAID" && ledger.earlyPay === null, "no open month in the plan");
  const next = { periodMonth: "2026-12", dueAt: new Date(Date.UTC(2026, 11, 7)), amountMinor: 200000, paidMinor: 0 };
  const soon = currentCycle(withEarly({ ledger: [next] }, { hasPaymentPlan: true }), today);
  assert.ok(soon?.state === "PAID" && soon.earlyPay?.upcomingMonth === "December 2026");
  const far = currentCycle(withEarly({ ledger: [next] }, { hasPaymentPlan: true }), pkt(2026, 11, 20));
  assert.ok(far?.state === "PAID" && far.earlyPay === null, "not before the early window");
  const ending = currentCycle(withEarly({ ledger: [next] }, { hasPaymentPlan: true, programmeEnd: today }), today);
  assert.ok(ending?.state === "PAID" && ending.earlyPay === null, "nothing after the programme ends");
});

test("early pay: overdue while the sweep has not yet marked it due is still payable", () => {
  const late = pkt(2026, 12, 9);
  assert.deepEqual(earlyPayEligible(early(), late), { upcomingMonth: "December 2026", upcomingDueAt: dec7.toISOString() });
  const r = currentCycle(withEarly(), late);
  assert.ok(r?.state === "PAID" && r.earlyPay?.upcomingDueAt === dec7.toISOString());
});

test("early pay: only a paid, active, uncancelled monthly order", () => {
  const today = pkt(2026, 12, 6);
  for (const paymentState of ["UNPAID", "REJECTED", "FAILED", "AWAITING_REVIEW", "PROCESSING", "REFUNDED"])
    assert.equal(earlyPayEligible(early({ paymentState }), today), null, paymentState);
  assert.equal(earlyPayEligible(early({ enrolmentState: "PENDING" }), today), null);
  assert.equal(earlyPayEligible(early({ cancelled: true }), today), null);
  assert.equal(earlyPayEligible(early({ plan: "ANNUAL" }), today), null);
  assert.equal(earlyPayEligible(early({ paidCount: 0 }), today), null);
  assert.equal(earlyPayEligible(early({ nextBillingAt: null }), today), null);
  assert.equal(earlyPayEligible(early({ programmeEnd: pkt(2026, 12, 1) }), today), null);
  // Without the early inputs the card never offers it.
  const r = currentCycle(order({ method: "JAZZCASH" }), today);
  assert.ok(r?.state === "PAID" && r.earlyPay === null);
});

test("early pay: scholarship, sponsor and pending settlement stay with staff", () => {
  const today = pkt(2026, 12, 6);
  assert.ok(earlyPayEligible(early(), today), "a flat agreed student is offered it");
  for (const signal of Object.keys(NO_STAFF_SIGNALS) as (keyof StaffManagedSignals)[]) {
    const signals = { ...NO_STAFF_SIGNALS, [signal]: true };
    assert.equal(earlyPayEligible(early({ signals }), today), null, signal);
    const card = currentCycle(withEarly({}, { signals }), today);
    assert.ok(card?.state === "PAID" && card.earlyPay === null, signal);
  }
});

test("early pay: EasyPaisa is a manual method, at the student's own agreed amount", () => {
  const today = pkt(2026, 12, 6);
  assert.deepEqual(earlyPayEligible(early({ method: "EASYPAISA" }), today), { upcomingMonth: "December 2026", upcomingDueAt: dec7.toISOString() });
  for (const amountMinor of [350000, 300000, 225000, 200000, 100000])
    assert.ok(earlyPayEligible(early({ method: "EASYPAISA", amountMinor, lastPaymentMinor: amountMinor }), today), String(amountMinor));
  const card = currentCycle(withEarly({ method: "EASYPAISA", amountMinor: 225000 }, { lastPaymentMinor: 225000 }), today);
  assert.ok(card?.state === "PAID" && card.earlyPay?.upcomingDueAt === dec7.toISOString());
  const due = currentCycle(order({ method: "EASYPAISA", amountMinor: 225000, paymentState: "UNPAID" }), today);
  assert.ok(due?.state === "DUE" && due.route === "MANUAL" && due.amountMinor === 225000);
  // Cash and other are not manual monthly methods.
  for (const method of ["CASH", "OTHER"]) assert.equal(earlyPayEligible(early({ method }), today), null, method);
});

test("early pay: a fee reduction, agreement or plan approval no longer refuses; a refund or a different last payment does", () => {
  const today = pkt(2026, 12, 6);
  // The reduced / agreed amount is simply the order's amount.
  assert.ok(earlyPayEligible(early({ amountMinor: 200000, lastPaymentMinor: 200000 }), today));
  assert.equal(earlyPayEligible(early({ refundedMinor: 1 }), today), null);
  assert.equal(earlyPayEligible(early({ lastPaymentMinor: 300000 }), today), null);
  assert.equal(earlyPayEligible(early({ lastPaymentMinor: null }), today), null);
  assert.equal(earlyPayEligible(early({ archived: true }), today), null);
});

test("every manual method with locked terms and no staff plan owing this month gets the upload route", () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"])
    for (const paymentState of ["UNPAID", "REJECTED", "FAILED"]) {
      const r = currentCycle(order({ method, paymentState }), now);
      assert.ok(r?.state === "DUE" && r.route === "MANUAL", `${method} ${paymentState}`);
    }
});

test("a manual order with no locked terms is sent to payment support, never to a form the endpoint refuses", () => {
  // submitSirahEvidence refuses an order without locked terms, and staff
  // record its months in the ledger (paysMonthlyInApp).
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]) {
    const r = currentCycle(order({ method, paymentState: "UNPAID", hasTerms: false }), now);
    assert.ok(r?.state === "DUE" && r.route === "SUPPORT", method);
  }
  // Nor is early payment offered: it is a receipt upload too.
  const paid = currentCycle(withEarly({ hasTerms: false }), pkt(2026, 12, 6));
  assert.ok(paid?.state === "PAID" && paid.earlyPay === null);
});
