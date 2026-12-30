import test from "node:test";
import assert from "node:assert/strict";
import { scholarshipApplicationSchema, approvedMoney, SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";
import { canAccessSirah } from "../services/sirah-confirmation.service";

const application = { fullName: "A Student", email: "student@example.org", phone: "+447911123456", countryCode: "GB", arrangementType: "FULL", currency: "GBP", requestedAmount: "", reason: "I need help with the course fee." };
test("validates arrangement and currency precision", () => {
  assert.equal(scholarshipApplicationSchema.safeParse(application).success, true);
  assert.equal(scholarshipApplicationSchema.safeParse({ ...application, arrangementType: "PARTIAL", requestedAmount: "12.34" }).success, true);
  assert.equal(scholarshipApplicationSchema.safeParse({ ...application, arrangementType: "PARTIAL", requestedAmount: "0" }).success, false);
  assert.equal(scholarshipApplicationSchema.safeParse({ ...application, arrangementType: "PARTIAL", requestedAmount: "12.345" }).success, false);
  assert.equal(scholarshipApplicationSchema.safeParse({ ...application, phone: "abc" }).success, false);
  assert.equal(approvedMoney("10.25", "GBP", true), 1025);
  assert.throws(() => approvedMoney("0", "GBP", false));
});
test("only a specifically approved active scholarship order grants access without fake payment", () => {
  const base = { enrolmentState: "ACTIVE", paidCount: 0, programmeEnd: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null };
  assert.equal(canAccessSirah(base), false);
  assert.equal(canAccessSirah({ ...base, pricingVersion: SCHOLARSHIP_ORDER_VERSION }), true);
  assert.equal(canAccessSirah({ ...base, pricingVersion: SCHOLARSHIP_ORDER_VERSION, enrolmentState: "CANCELLED" }), false);
});
test("a full scholarship is never locked out by what an earlier paying plan left behind", () => {
  const now = new Date("2026-12-31T07:00:00Z"), past = new Date("2026-12-06T19:00:00Z"), later = new Date("2027-10-06T19:00:00Z");
  // Paid November by JazzCash, then moved to a free place; the sweep paused it.
  const old = { plan: "MONTHLY", method: "JAZZCASH", paidCount: 1, enrolmentState: "PENDING", accessEndsAt: new Date("2026-12-15T19:00:00Z"), programmeStart: new Date("2026-11-07T00:00:00Z"), programmeEnd: later, cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: past, cancelledAt: null };
  const free = { ...old, pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 };
  assert.equal(canAccessSirah({ ...old, pricingVersion: "v", amountMinor: 300000 }, now), false, "the same record, still paying");
  for (const enrolmentState of ["PENDING", "ACTIVE", "COMPLETED"]) assert.equal(canAccessSirah({ ...free, enrolmentState }, now), true, enrolmentState);
  for (const method of ["STRIPE", "BANK_TRANSFER", null]) assert.equal(canAccessSirah({ ...free, method, paidCount: 0 }, now), true, String(method));
  // Still closed: the programme is over, or the place itself was cancelled.
  assert.equal(canAccessSirah({ ...free, programmeEnd: past }, now), false);
  assert.equal(canAccessSirah({ ...free, enrolmentState: "CANCELLED" }, now), false);
  assert.equal(canAccessSirah({ ...free, cancelledAt: past }, now), false);
  // A partial scholarship has a fee, so its paid months still decide.
  assert.equal(canAccessSirah({ ...free, enrolmentState: "ACTIVE", amountMinor: 100000 }, now), false);
});
