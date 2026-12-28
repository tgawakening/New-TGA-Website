/* The read-only first due date report (lib/sirah/first-due-report.ts).
 * Pure: no database or provider.   npm run test:sirah-first-due-report */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chargeOutlook, firstDueCheck, methodGroup, type SubscriptionFacts } from "../lib/sirah/first-due-report";

const pk = (day: string) => new Date(Date.parse(`${day}T00:00:00+05:00`));
const cohort = { billingDay: 7, graceDay: 15 };
const flag = (start: string | null, firstDue: string | null, plan = "MONTHLY") =>
  firstDueCheck({ plan, programmeStart: start ? pk(start) : null, cycleBillingDay: firstDue ? 7 : null, cycleGraceDay: firstDue ? 15 : null, cycleFirstDueAt: firstDue ? pk(firstDue) : null }, cohort);

test("the flag compares the stored first due date with the billing rule", () => {
  assert.deepEqual(flag("2026-11-30", "2027-01-07"), { flag: "MONTH LATE", correct: pk("2026-12-07") });
  assert.equal(flag("2026-11-30", "2026-12-07").flag, "CORRECT");
  assert.equal(flag("2026-12-01", "2027-01-07").flag, "CORRECT");
  assert.equal(flag("2026-12-20", "2027-01-07").flag, "CORRECT");
  assert.equal(flag("2026-11-05", "2027-02-07").flag, "2+ MONTHS LATE");
  assert.equal(flag("2026-12-20", "2026-12-07").flag, "OTHER MISMATCH");
  assert.equal(flag("2026-11-30", null).flag, "NO FIRST DUE");
  assert.equal(flag(null, "2027-01-07").flag, "NO START DATE");
  assert.equal(flag("2026-11-30", null, "ANNUAL").flag, "NOT MONTHLY");
});

test("the start is read in Pakistan time", () => {
  // 30 November 20:00 UTC is already 1 December in Pakistan.
  const r = firstDueCheck({ plan: "MONTHLY", programmeStart: new Date("2026-11-30T20:00:00Z"), cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: pk("2027-01-07") }, cohort);
  assert.equal(r.flag, "CORRECT");
});

const sub = (over: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({ status: "active", nextCharge: pk("2027-01-07"), stopsAt: pk("2027-12-07"), stopsAtPeriodEnd: false, unpaidInvoice: false, ...over });

test("13th charge: counted from payments made and the charges left before the stop date", () => {
  assert.deepEqual(chargeOutlook(sub(), 2), { kind: "OVER", total: 13, thirteenth: pk("2027-11-07") });
  assert.deepEqual(chargeOutlook(sub(), 1), { kind: "OK", total: 12 });
  assert.deepEqual(chargeOutlook(sub({ stopsAt: pk("2027-11-07") }), 2), { kind: "OK", total: 12 });
  assert.deepEqual(chargeOutlook(sub({ unpaidInvoice: true }), 1), { kind: "OVER", total: 13, thirteenth: pk("2027-11-07") });
  assert.deepEqual(chargeOutlook(sub({ stopsAt: null }), 2), { kind: "NO STOP DATE" });
  assert.deepEqual(chargeOutlook(sub({ stopsAt: null, stopsAtPeriodEnd: true }), 2), { kind: "OK", total: 2 });
  assert.deepEqual(chargeOutlook(sub({ status: "canceled" }), 2), { kind: "ENDED" });
  assert.deepEqual(chargeOutlook(sub({ nextCharge: null }), 2), { kind: "UNKNOWN" });
});

test("methods are grouped as manual, card or PayPal", () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]) assert.equal(methodGroup(method), "Manual");
  assert.equal(methodGroup("STRIPE"), "Card (Stripe)");
  assert.equal(methodGroup("PAYPAL"), "PayPal");
  assert.equal(methodGroup(null), "No / other method");
});

test("the runner has no write call", () => {
  const source = readFileSync(new URL("./sirah-first-due-report.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\.(create|createMany|update|updateMany|upsert|delete|deleteMany|cancel|\$transaction|\$executeRaw\w*|\$queryRaw\w*)\b/);
});
