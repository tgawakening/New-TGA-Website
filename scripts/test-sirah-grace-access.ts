import test from "node:test";
import assert from "node:assert/strict";
import { canAccessSirah } from "../services/sirah-confirmation.service";
import { startCycle, DEFAULT_SIRAH_CYCLE as C } from "../lib/sirah/billing-cycle";
import { sirahGraceAccessActive, sirahGraceAccessNote } from "../lib/sirah/fee-status";
import { registerFeeStatus, type RegisterOrder } from "../lib/sirah/register-sheet-rows";
import { graceAccessEndOfDay } from "../services/sirah-grace-access.service";

const pk = (iso: string) => new Date(`${iso.includes("T") ? iso : `${iso}T00:00:00`}+05:00`);

// A bank-transfer monthly student who paid one month and is now past its grace (16 Dec).
const lapsed = {
  ...startCycle(pk("2026-11-17"), C),
  plan: "MONTHLY" as const,
  method: "BANK_TRANSFER" as const,
  programmeStart: pk("2026-11-17"),
  programmeEnd: pk("2027-11-17"),
  paidCount: 1,
  enrolmentState: "ACTIVE",
  accessEndsAt: pk("2026-12-16"),
};
const now = pk("2026-12-20");
const until = graceAccessEndOfDay("2026-12-31")!;

test("grace reopens access for a lapsed unpaid student, until the end of the chosen day", () => {
  assert.equal(canAccessSirah(lapsed, now), false, "lapsed without grace");
  assert.equal(canAccessSirah({ ...lapsed, graceAccessUntil: until }, now), true);
  assert.equal(canAccessSirah({ ...lapsed, graceAccessUntil: until }, pk("2026-12-31T23:59:59")), true, "last second of the day");
  assert.equal(canAccessSirah({ ...lapsed, graceAccessUntil: until }, pk("2027-01-01")), false, "expires on its own");
});

test("grace never paid: a student with no payment at all gets in too", () => {
  const unpaid = { ...lapsed, paidCount: 0, accessEndsAt: null, method: "STRIPE" as const, plan: "ANNUAL" as const };
  assert.equal(canAccessSirah(unpaid, now), false);
  assert.equal(canAccessSirah({ ...unpaid, graceAccessUntil: until }, now), true);
});

test("grace does not override cancelled or ended programmes", () => {
  const graced = { ...lapsed, graceAccessUntil: until };
  assert.equal(canAccessSirah({ ...graced, enrolmentState: "CANCELLED" }, now), false);
  assert.equal(canAccessSirah({ ...graced, cancelledAt: pk("2026-12-18") }, now), false);
  assert.equal(canAccessSirah({ ...graced, programmeEnd: pk("2026-12-19") }, now), false);
  assert.equal(canAccessSirah({ ...graced, enrolmentState: "COMPLETED" }, now), true);
});

test("grace opens access for a lapsed student the sweep moved to PENDING", () => {
  // Owes December, access lapsed, enrolment PENDING: exactly who grace is for.
  const pending = { ...lapsed, enrolmentState: "PENDING" };
  assert.equal(canAccessSirah(pending, now), false, "no access without grace");
  const graced = { ...pending, graceAccessUntil: graceAccessEndOfDay("2026-12-25")! };
  assert.equal(canAccessSirah(graced, now), true, "an existing grant applies at once");
  assert.equal(canAccessSirah(graced, pk("2026-12-26")), false, "and still ends on its own");
  assert.equal(sirahGraceAccessActive(graced, now), true);
  assert.equal(canAccessSirah({ ...graced, paidCount: 0, accessEndsAt: null }, now), true, "never paid, pending");
});

test("an expired grant falls through to the unchanged rule", () => {
  const paid = { ...lapsed, paidCount: 2, accessEndsAt: pk("2027-01-16") };
  assert.equal(canAccessSirah({ ...paid, graceAccessUntil: pk("2026-12-01") }, now), true, "paid access still works");
  assert.equal(canAccessSirah({ ...lapsed, graceAccessUntil: pk("2026-12-01") }, now), false);
});

test("end of day is Pakistan time and invalid days are refused", () => {
  assert.equal(until.toISOString(), "2026-12-31T18:59:59.999Z");
  assert.equal(graceAccessEndOfDay("2027-02-30"), null);
  assert.equal(graceAccessEndOfDay("2026-13-01"), null);
});

test("the register sheet status gains a suffix only while grace is open", () => {
  const order: RegisterOrder = {
    owedMonth: null, planPaidTo: null,
    createdAt: pk("2026-11-17"), countryName: "Pakistan", phoneE164: "+923000000000", plan: "MONTHLY", method: "BANK_TRANSFER",
    currency: "PKR", amountMinor: 300000, paidMinor: 300000, refundedMinor: 0, paidCount: 1, pricingVersion: "v1",
    paymentState: "PAID", enrolmentState: "ACTIVE", nextBillingAt: pk("2026-12-07"), hasMonthlyPlan: false,
    cancelledAt: null, accessEndsAt: null, leftType: null, leftReason: null,
    user: { fullName: "A", email: "a@example.org" }, events: [],
  };
  assert.equal(registerFeeStatus(order, now), "December pending");
  assert.equal(registerFeeStatus({ ...order, graceAccessUntil: until }, now), "December pending - access granted to 31 Dec 2026");
  assert.equal(registerFeeStatus({ ...order, graceAccessUntil: until }, pk("2027-01-01")), "December pending");
  // The staff reason rides along on the same line while the grant is open.
  const graced = { ...order, graceAccessUntil: until, graceAccessReason: "Salary on the 25th" };
  assert.equal(registerFeeStatus(graced, now), "December pending - access granted to 31 Dec 2026 (reason: Salary on the 25th)");
  assert.equal(
    registerFeeStatus({ ...graced, graceAccessReason: "  Salary\r\non the   25th\n" }, now),
    "December pending - access granted to 31 Dec 2026 (reason: Salary on the 25th)",
    "a multi-line reason stays on one line",
  );
  assert.equal(registerFeeStatus({ ...graced, graceAccessReason: "   " }, now), "December pending - access granted to 31 Dec 2026");
  assert.equal(registerFeeStatus(graced, pk("2027-01-01")), "December pending", "no reason once the grant has passed");
  assert.equal(sirahGraceAccessNote({ graceAccessUntil: until, enrolmentState: "CANCELLED" }, now), "");
  assert.equal(sirahGraceAccessNote({ graceAccessUntil: until, enrolmentState: "PENDING" }, now), " - access granted to 31 Dec 2026");
  assert.equal(sirahGraceAccessActive({ graceAccessUntil: null, enrolmentState: "ACTIVE" }, now), false);
});
