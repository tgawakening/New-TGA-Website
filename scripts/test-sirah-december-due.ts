/* One-off fix: November 2026 joiners owe December (lib/sirah/december-due-fix.ts).
 * Pure: no database.   npm run test:sirah-december-due */
import test from "node:test";
import assert from "node:assert/strict";
import {
  NEW_FIRST_DUE,
  OLD_FIRST_DUE,
  dueFieldsFromJson,
  dueFieldsJson,
  planDecemberDue,
  stateAfterSweep,
  type DecemberDueOrder,
} from "../lib/sirah/december-due-fix";
import { NO_STAFF_SIGNALS } from "../lib/sirah/standard-monthly";

const pk = (local: string) => new Date(Date.parse(`${local.length === 10 ? `${local}T00:00:00` : local}+05:00`));
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

/** A bank-transfer student who joined and paid 3,500 on 25 Nov 2026, set to 7 Jan under the old rule. */
const base: DecemberDueOrder = {
  plan: "MONTHLY",
  method: "BANK_TRANSFER",
  providerSubscriptionId: null,
  createdAt: pk("2026-11-25T14:00:00"),
  programmeStart: pk("2026-11-25T14:00:00"),
  cycleBillingDay: 7,
  cycleGraceDay: 15,
  cycleFirstDueAt: pk("2027-01-07"),
  programmeEnd: pk("2027-12-07"),
  nextBillingAt: pk("2027-01-07"),
  accessEndsAt: pk("2027-01-16"),
  paidCount: 1,
  paidMinor: 350000,
  refundedMinor: 0,
  amountMinor: 350000,
  paymentState: "PAID",
  enrolmentState: "ACTIVE",
  cancelledAt: null,
  archivedAt: null,
  excludedAt: null,
  hasLedgerPlan: false,
  ledgerTotalMinor: 0,
  signals: NO_STAFF_SIGNALS,
};

test("the constants are 00:00 Pakistan time on the 7th", () => {
  assert.equal(iso(OLD_FIRST_DUE), iso(pk("2027-01-07")));
  assert.equal(iso(NEW_FIRST_DUE), iso(pk("2026-12-07")));
});

test("a late-November joiner moves to 7 December; paid count and money are untouched", () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]) {
    const p = planDecemberDue({ ...base, method });
    assert.equal(p.outcome, "FIX", method);
    assert.equal(iso(p.after!.cycleFirstDueAt), iso(pk("2026-12-07")));
    assert.equal(iso(p.after!.programmeEnd), iso(pk("2027-11-07")), "twelve payments from 7 Dec");
    assert.equal(iso(p.after!.nextBillingAt), iso(pk("2026-12-07")), "December is the next due");
    assert.equal(iso(p.after!.accessEndsAt), iso(pk("2026-12-16")), "access through 15 Dec");
    assert.deepEqual(Object.keys(p.after!).sort(), ["accessEndsAt", "cycleFirstDueAt", "nextBillingAt", "programmeEnd"]);
  }
  // The very end of November, Pakistan time.
  assert.equal(planDecemberDue({ ...base, createdAt: pk("2026-11-30T23:59:00"), programmeStart: pk("2026-11-30T23:59:00") }).outcome, "FIX");
});

test("idempotent: an order already moved reports DONE and is not written again", () => {
  const fixed = planDecemberDue(base);
  const again = planDecemberDue({ ...base, ...fixed.after! });
  assert.equal(again.outcome, "DONE");
  assert.equal(again.after, null);
});

test("exclusions: never changed", () => {
  const cases: [string, Partial<DecemberDueOrder>][] = [
    ["card subscription", { method: "STRIPE", providerSubscriptionId: "sub_1" }],
    ["manual method with a provider subscription", { providerSubscriptionId: "sub_1" }],
    ["PayPal", { method: "PAYPAL" }],
    ["annual", { plan: "ANNUAL" }],
    ["joined in December", { createdAt: pk("2026-12-01T00:00:00"), programmeStart: pk("2026-12-01T00:00:00") }],
    ["joined in October", { createdAt: pk("2026-10-31T23:00:00") }],
    ["ledger covers two months", { ledgerTotalMinor: 700000 }],
    ["ledger covers more than two months", { ledgerTotalMinor: 1050000 }],
    ["paid amount covers two months", { paidMinor: 700000 }],
    ["two payments counted", { paidCount: 2 }],
    ["no payment counted", { paidCount: 0, paidMinor: 0 }],
    ["cancelled", { cancelledAt: pk("2026-12-01") }],
    ["cancelled state", { enrolmentState: "CANCELLED" }],
    ["archived", { archivedAt: pk("2026-12-01") }],
    ["excluded", { excludedAt: pk("2026-12-01") }],
    ["scholarship", { signals: { ...NO_STAFF_SIGNALS, scholarship: true } }],
    ["sponsor", { signals: { ...NO_STAFF_SIGNALS, sponsored: true } }],
    ["pending settlement", { signals: { ...NO_STAFF_SIGNALS, pendingSettlement: true } }],
    ["ledger plan", { hasLedgerPlan: true }],
    ["refund", { refundedMinor: 100000 }],
    ["first due already 7 Feb", { cycleFirstDueAt: pk("2027-02-07") }],
    ["legacy schedule", { cycleFirstDueAt: null, cycleBillingDay: null, cycleGraceDay: null }],
    ["first paid in December", { programmeStart: pk("2026-12-02T10:00:00") }],
  ];
  for (const [name, change] of cases) {
    const p = planDecemberDue({ ...base, ...change });
    assert.equal(p.outcome, "SKIP", name);
    assert.equal(p.after, null, name);
  }
  // Just under two months recorded is still fixed.
  assert.equal(planDecemberDue({ ...base, ledgerTotalMinor: 699999 }).outcome, "FIX");
});

test("after the sweep: a passed 7 December makes the order UNPAID with access through 15 December", () => {
  const p = planDecemberDue(base);
  const swept = stateAfterSweep(base, p.after!, pk("2026-12-08T12:00:00"));
  assert.equal(swept.paymentState, "UNPAID");
  assert.equal(iso(swept.accessEndsAt), iso(pk("2026-12-16")));
  // Before the due date nothing changes yet.
  assert.equal(stateAfterSweep(base, p.after!, pk("2026-12-06T12:00:00")).paymentState, "PAID");
});

test("the audit round-trips the four dates exactly, and only those", () => {
  const p = planDecemberDue(base);
  const json = JSON.parse(JSON.stringify(dueFieldsJson({ ...p.before, paidCount: 9 } as never)));
  assert.deepEqual(Object.keys(json).sort(), ["accessEndsAt", "cycleFirstDueAt", "nextBillingAt", "programmeEnd"]);
  assert.deepEqual(dueFieldsFromJson(json), p.before);
  assert.deepEqual(dueFieldsFromJson(JSON.parse(JSON.stringify(dueFieldsJson(p.after!)))), p.after);
});
