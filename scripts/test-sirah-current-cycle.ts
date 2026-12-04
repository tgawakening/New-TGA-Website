/* "Pay this month": which cycle a monthly Sīrah order owes now.
 * Pure: no database or provider is touched.
 *   npm run test:sirah-current-cycle */
import test from "node:test";
import assert from "node:assert/strict";
import { dueAfterPayments } from "../lib/sirah/billing-cycle";
import { currentCycle, type CurrentCycleInput } from "../lib/sirah/current-cycle";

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

test("ledger plan: an owed period is due via support, a paid one is not", () => {
  const owed = currentCycle(
    order({ ledger: [{ periodMonth: "2026-12", dueAt: new Date(Date.UTC(2026, 11, 7)), amountMinor: 350000, paidMinor: 100000 }] }),
    now,
  );
  assert.ok(owed?.state === "DUE" && owed.route === "SUPPORT" && owed.amountMinor === 250000);
  const paid = currentCycle(
    order({ ledger: [{ periodMonth: "2026-12", dueAt: new Date(Date.UTC(2026, 11, 7)), amountMinor: 350000, paidMinor: 350000 }] }),
    now,
  );
  assert.ok(paid?.state === "PAID" && paid.month === "December 2026");
});
