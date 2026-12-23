import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SIRAH_CYCLE as C, billingMonthWindow } from "../lib/sirah/billing-cycle";
import { sumSirahFeeMonth, type SirahFeeMonthOrder } from "../lib/sirah/payment-totals";
import { sirahBillingMonthSets } from "../services/sirah-group.service";

const pk = (iso: string) => new Date(`${iso}+05:00`);
const dec = billingMonthWindow(pk("2026-12-10T12:00:00"), C);
const sets = sirahBillingMonthSets(dec.start);
// The pending set's date branch (its other branch is an unsettled payment).
const pendingByDate = (s: ReturnType<typeof sirahBillingMonthSets>) =>
  (s.pending.OR[0].nextBillingAt as { lte: Date }).lte;
// Evaluate the two Prisma nextBillingAt filters for one student.
const inPaid = (next: Date) => next > (sets.paid.nextBillingAt as { gt: Date }).gt;
const inPending = (next: Date) => next <= pendingByDate(sets);

test("paid and pending split on this month's billing day and cover everyone once", () => {
  // Paid December early (money received 30 November): next charge 7 January.
  assert.ok(inPaid(pk("2027-01-07T00:00:00")) && !inPending(pk("2027-01-07T00:00:00")));
  // Stripe December charge on the 17th: next charge 17 January.
  assert.ok(inPaid(pk("2027-01-17T00:00:00")));
  // Still owes December: next charge is the 7 December billing day.
  assert.ok(inPending(pk("2026-12-07T00:00:00")) && !inPaid(pk("2026-12-07T00:00:00")));
  // Overdue since November.
  assert.ok(inPending(pk("2026-11-07T00:00:00")));
  // Both sets share every other condition, except that collected revenue
  // needs a payment on record (owing does not: an active payer with nothing
  // paid yet still owes the month), and an unsettled payment (failed,
  // processing, under review) is pending, never paid, whatever the date.
  const unsettled = ["AWAITING_REVIEW", "PROCESSING", "FAILED"];
  const { paidCount, paymentState, ...paidRest } = sets.paid;
  const { OR, ...pendingRest } = sets.pending;
  assert.deepEqual(paidCount, { gt: 0 });
  assert.deepEqual(paymentState, { notIn: unsettled });
  assert.deepEqual(OR[1], { paymentState: { in: unsettled } });
  assert.deepEqual({ ...paidRest, nextBillingAt: null }, { ...pendingRest, nextBillingAt: null });
});

test("the count cards and the revenue card turn over together on the 7th", () => {
  const before = billingMonthWindow(pk("2027-01-06T23:59:59"), C);
  const after = billingMonthWindow(pk("2027-01-07T00:00:00"), C);
  assert.equal(before.monthName, "December");
  assert.equal(after.monthName, "January");
  // A student paid through 7 January is paid for December, then owes January.
  const due = pk("2027-01-07T00:00:00");
  assert.ok(due > sirahBillingMonthSets(before.start).paid.nextBillingAt.gt);
  assert.ok(due <= pendingByDate(sirahBillingMonthSets(after.start)));
});

const order = (o: Partial<SirahFeeMonthOrder>): SirahFeeMonthOrder => ({
  orderId: Math.random().toString(36), currency: "PKR", method: "JAZZCASH", feeMinor: 600000, paid: true, refundMinor: 0, partnerCode: null, ...o,
});

test("fee-month revenue: collected from paid students, outstanding from pending, refunds netted", () => {
  const [pkr, gbp] = sumSirahFeeMonth([
    order({}), // paid December early (in November): still December revenue
    order({ method: "BANK_TRANSFER" }),
    order({ paid: false }), // owes December: outstanding, not collected
    order({ refundMinor: 200000 }), // partly refunded this month
    order({ refundMinor: 900000 }), // refund larger than the fee: capped
    order({ currency: "GBP", method: "STRIPE", feeMinor: 2500 }),
    order({ currency: "GBP", method: null, feeMinor: 2500, paid: false }),
  ]);
  assert.equal(pkr.currency, "PKR");
  assert.equal(pkr.paidStudents, 4);
  assert.equal(pkr.collectedMinor, 600000 + 600000 + 400000 + 0);
  assert.equal(pkr.refundedMinor, 200000 + 600000);
  assert.equal(pkr.pendingStudents, 1);
  assert.equal(pkr.outstandingMinor, 600000);
  assert.deepEqual(pkr.methods.map((m) => m.method), ["JAZZCASH", "BANK_TRANSFER"]);
  assert.equal(gbp.collectedMinor, 2500);
  assert.equal(gbp.outstandingMinor, 2500);
  assert.deepEqual(gbp.methods.map((m) => m.method), ["STRIPE", "NOT_RECORDED"]);
});

test("a pending student's refund never reduces the outstanding fee", () => {
  const [pkr] = sumSirahFeeMonth([order({ paid: false, refundMinor: 600000 })]);
  assert.equal(pkr.outstandingMinor, 600000);
  assert.equal(pkr.refundedMinor, 0);
});
