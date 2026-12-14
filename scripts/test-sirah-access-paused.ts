/* Why a student's Sīrah classroom is closed: the reason and the words shown on
 * Today, Classes and the Classroom. Pure: no database is touched.
 *   npm run test:sirah-access-paused */
import test from "node:test";
import assert from "node:assert/strict";
import { accessPausedReason, type AccessPausedOrder } from "../lib/sirah/access-paused";
import type { CurrentCycle } from "../lib/sirah/current-cycle";
import { accessPausedCopy } from "../components/app/access-paused-notice";

const now = new Date("2026-12-16T12:00:00Z");
const past = new Date("2026-12-15T18:59:59Z");
const future = new Date("2027-01-15T18:59:59Z");

function order(over: Partial<AccessPausedOrder> = {}): AccessPausedOrder {
  return {
    paymentState: "UNPAID",
    enrolmentState: "ACTIVE",
    paidCount: 1,
    cancelled: false,
    accessEndsAt: past,
    programmeEnd: null,
    scholarship: false,
    ...over,
  };
}

const due = (over: Partial<Extract<CurrentCycle, { state: "DUE" }>> = {}): CurrentCycle => ({
  orderId: "o1",
  method: "BANK_TRANSFER",
  state: "DUE",
  route: "MANUAL",
  month: "December 2026",
  dueAt: "2026-12-06T19:00:00.000Z",
  graceEndsAt: past.toISOString(),
  paused: false,
  rejected: false,
  failed: false,
  amountMinor: 300000,
  currency: "PKR",
  ...over,
});

test("enrolled, this month unpaid past the grace day: the month and amount from the current cycle", () => {
  const r = accessPausedReason(order(), due(), now);
  assert.equal(r.reason, "LAPSED");
  assert.ok(r.reason === "LAPSED");
  assert.equal(r.month, "December 2026");
  assert.match(r.amount ?? "", /PKR/);
  const copy = accessPausedCopy(r);
  assert.equal(copy.title, "Your December 2026 fee is pending");
  assert.match(copy.body, /classes and recordings are paused/);
  assert.match(copy.body, /Access resumes as soon as your payment is verified/);
  assert.deepEqual(copy.action, { label: "Pay now", href: "/dashboard#payments", primary: true });
  assert.doesNotMatch(`${copy.title} ${copy.body}`, /enrolment is confirmed/);
});

test("a rejected receipt asks for it again; still Pay now", () => {
  const r = accessPausedReason(order({ paymentState: "REJECTED" }), due({ rejected: true }), now);
  assert.ok(r.reason === "LAPSED" && r.rejected);
  const copy = accessPausedCopy(r);
  assert.match(copy.body, /could not be verified/);
  assert.equal(copy.action?.label, "Pay now");
});

test("access lapsed before the sweep marks the month due (order still reads PAID)", () => {
  const paidCycle: CurrentCycle = {
    orderId: "o1",
    method: "BANK_TRANSFER",
    state: "PAID",
    month: "November 2026",
    nextDueAt: "2026-12-06T19:00:00.000Z",
    autoCharge: false,
    earlyPay: { upcomingMonth: "December 2026", upcomingDueAt: "2026-12-06T19:00:00.000Z" },
  };
  const r = accessPausedReason(order({ paymentState: "PAID" }), paidCycle, now);
  assert.ok(r.reason === "LAPSED");
  assert.equal(r.month, "December 2026");
  assert.equal(accessPausedCopy(r).title, "Your December 2026 fee is pending");
  // With no month known, the copy stays generic rather than guessing.
  const generic = accessPausedReason(order({ paymentState: "PAID" }), null, now);
  assert.ok(generic.reason === "LAPSED" && generic.month === null);
  assert.equal(accessPausedCopy(generic).title, "This month's fee is pending");
});

test("a receipt awaiting review: received and being verified, no Pay button", () => {
  const pending: CurrentCycle = { orderId: "o1", method: "BANK_TRANSFER", state: "PENDING_VERIFICATION", month: "December 2026", dueAt: null, amountMinor: 300000, currency: "PKR" };
  const r = accessPausedReason(order({ paymentState: "AWAITING_REVIEW" }), pending, now);
  assert.deepEqual(r, { reason: "VERIFYING", month: "December 2026", first: false });
  const copy = accessPausedCopy(r);
  assert.match(copy.title, /received your receipt for December 2026/);
  assert.match(copy.body, /as soon as it is confirmed/);
  assert.notEqual(copy.action?.label, "Pay now");
  assert.equal(copy.action?.primary, false);
  // A first receipt under review says the classroom opens, not "again".
  const first = accessPausedReason(order({ paymentState: "AWAITING_REVIEW", paidCount: 0, accessEndsAt: null }), null, now);
  assert.deepEqual(first, { reason: "VERIFYING", month: null, first: true });
  assert.match(accessPausedCopy(first).body, /Your classroom opens as soon as it is confirmed/);
});

test("first payment not made: complete your payment, never 'enrolment confirmed'", () => {
  const r = accessPausedReason(order({ paidCount: 0, enrolmentState: "PENDING", accessEndsAt: null }), null, now);
  assert.deepEqual(r, { reason: "FIRST_PAYMENT", rejected: false, failed: false });
  const copy = accessPausedCopy(r);
  assert.equal(copy.title, "Complete your payment to unlock the classroom");
  assert.equal(copy.action?.href, "/dashboard#payments");
  assert.doesNotMatch(`${copy.title} ${copy.body}`, /confirmed/);
});

test("a card payment in flight is processing", () => {
  assert.deepEqual(accessPausedReason(order({ paymentState: "PROCESSING", paidCount: 0 }), null, now), { reason: "PROCESSING" });
});

test("a scholarship application waits for approval, not payment", () => {
  const r = accessPausedReason(order({ paidCount: 0, paymentState: "UNPAID", enrolmentState: "PENDING", scholarship: true }), null, now);
  assert.deepEqual(r, { reason: "UNDER_REVIEW" });
  assert.doesNotMatch(accessPausedCopy(r).action?.label ?? "", /Pay/);
});

test("other closed states get a sensible, non-payment fallback", () => {
  assert.equal(accessPausedReason(order({ cancelled: true }), due(), now).reason, "CANCELLED");
  assert.equal(accessPausedReason(order({ enrolmentState: "CANCELLED" }), null, now).reason, "CANCELLED");
  assert.equal(accessPausedReason(order({ paymentState: "REFUNDED" }), null, now).reason, "REFUNDED");
  assert.equal(accessPausedReason(order({ programmeEnd: past }), due(), now).reason, "ENDED");
  assert.equal(accessPausedReason(null, null, now).reason, "NO_ORDER");
  // Paid and in date, yet closed (e.g. paused by staff): no payment claim.
  const paused = accessPausedReason(order({ paymentState: "PAID", accessEndsAt: future }), null, now);
  assert.equal(paused.reason, "PAUSED");
  for (const r of [
    accessPausedReason(order({ cancelled: true }), null, now),
    accessPausedReason(order({ programmeEnd: past }), null, now),
    paused,
    null,
  ]) {
    const copy = accessPausedCopy(r);
    assert.notEqual(copy.action?.label, "Pay now");
    assert.doesNotMatch(`${copy.title} ${copy.body}`, /enrolment is confirmed/);
  }
});
