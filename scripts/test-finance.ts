import { test } from "node:test";
import assert from "node:assert/strict";
import {
  committedDate,
  cyclePaid,
  paidCycles,
  feeStatusBucket,
  financeAccount,
  financeMonthTotals,
  monthOwed,
  partnerShareDue,
  pendingExpected,
  recognition,
  shiftMonth,
  toGbpPence,
  DEFAULT_FX_RATES,
  type FinancePayment,
} from "../lib/sirah/finance";
import { registerFeeStatus, type RegisterOrder } from "../lib/sirah/register-sheet-rows";

/* Pure: the finance methodology (lib/sirah/finance.ts). Accounts, cash vs
 * recognised revenue, annual 1/12 recognition and advance held, refunds in
 * their own month, GBP conversion, and Pending vs Expected from fee status. */

test("accounts: Stripe, Sis Areej for the manual methods, Other for the rest", () => {
  assert.equal(financeAccount("STRIPE"), "STRIPE");
  for (const method of ["BANK_TRANSFER", "BANK", "JAZZCASH", "EASYPAISA", "MANUAL"]) assert.equal(financeAccount(method), "AREEJ");
  assert.equal(financeAccount("PAYPAL"), "OTHER");
  assert.equal(financeAccount(null), "OTHER");
});

test("months shift across years", () => {
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-11", -11), "2025-12");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
});

test("monthly payments are recognised in full in the month paid only", () => {
  assert.deepEqual(recognition(1500, "2026-11", "2026-11", false), { recognisedMinor: 1500, advanceHeldMinor: 0 });
  assert.deepEqual(recognition(1500, "2026-11", "2026-12", false), { recognisedMinor: 0, advanceHeldMinor: 0 });
  assert.deepEqual(recognition(1500, "2026-12", "2026-11", false), { recognisedMinor: 0, advanceHeldMinor: 0 });
});

test("annual payments are recognised 1/12 a month and the twelve parts add up exactly", () => {
  let total = 0;
  for (let k = 0; k < 12; k++) total += recognition(32389, "2026-11", shiftMonth("2026-11", k), true).recognisedMinor;
  assert.equal(total, 32389);
  assert.deepEqual(recognition(32389, "2026-11", shiftMonth("2026-11", 11), true), { recognisedMinor: 2699, advanceHeldMinor: 0 });
  assert.deepEqual(recognition(32389, "2026-11", shiftMonth("2026-11", 12), true), { recognisedMinor: 0, advanceHeldMinor: 0 });
});

test("the spec example: two annual students in November hold £434.40 and recognise £39.49", () => {
  const payments: FinancePayment[] = [
    { account: "STRIPE", currency: "GBP", amountMinor: 15000, month: "2026-11", annual: true },
    { account: "STRIPE", currency: "GBP", amountMinor: 32389, month: "2026-11", annual: true },
  ];
  const nov = financeMonthTotals("2026-11", payments, [], DEFAULT_FX_RATES);
  assert.equal(nov.gbp.cash, 47389);
  assert.equal(nov.gbp.recognised, 3949);
  assert.equal(nov.gbp.advanceHeld, 43440);
  const dec = financeMonthTotals("2026-12", payments, [], DEFAULT_FX_RATES);
  assert.equal(dec.gbp.cash, 0);
  assert.equal(dec.gbp.recognised, 3949);
  assert.equal(dec.gbp.advanceHeld, 43440 - 3949);
});

test("refunds come off their own month, per account, and GBP totals convert every currency", () => {
  const payments: FinancePayment[] = [
    { account: "STRIPE", currency: "GBP", amountMinor: 10000, month: "2026-11", annual: false },
    { account: "STRIPE", currency: "USD", amountMinor: 12700, month: "2026-11", annual: false },
    { account: "AREEJ", currency: "PKR", amountMinor: 3700000, month: "2026-11", annual: false },
  ];
  const result = financeMonthTotals("2026-11", payments, [
    { account: "STRIPE", currency: "GBP", amountMinor: 2500, month: "2026-11" },
    { account: "AREEJ", currency: "PKR", amountMinor: 370000, month: "2026-12" },
  ], DEFAULT_FX_RATES);
  const stripe = result.accounts.find(item => item.account === "STRIPE")!;
  const areej = result.accounts.find(item => item.account === "AREEJ")!;
  assert.equal(stripe.gbp.cash, 20000);
  assert.equal(stripe.gbp.refunds, 2500);
  assert.equal(stripe.gbp.netRecognised, 17500);
  assert.equal(areej.currencies[0].refundMinor, 0, "December's refund is not November's");
  assert.equal(areej.gbp.cash, 10000);
  assert.equal(result.gbp.cash, 30000);
  assert.equal(result.accounts.some(item => item.account === "OTHER"), false, "an empty Other account is not shown");
});

test("a currency with no rate is named, not silently converted", () => {
  const result = financeMonthTotals("2026-11", [{ account: "STRIPE", currency: "AED", amountMinor: 5000, month: "2026-11", annual: false }], [], DEFAULT_FX_RATES);
  assert.deepEqual(result.unconverted, ["AED"]);
  assert.equal(result.gbp.cash, 0);
  assert.equal(toGbpPence(37000, "PKR", DEFAULT_FX_RATES), 100);
});

test("fee status: Expected when access is granted to a date, Pending when unpaid or declined", () => {
  assert.equal(feeStatusBucket("December pending - access granted to 31 Dec 2026 (reason: salary)"), "EXPECTED");
  assert.equal(feeStatusBucket("December pending"), "PENDING");
  assert.equal(feeStatusBucket("Pending payment"), "PENDING");
  assert.equal(feeStatusBucket("Card declined"), "PENDING");
  assert.equal(feeStatusBucket("Paid (refund pending)"), null);
  assert.equal(feeStatusBucket("Up to date"), null);
  assert.equal(committedDate("December pending - access granted to 5 Jan 2027 (reason: x)"), "5 Jan 2027");
  assert.equal(committedDate("December pending"), null);
});

test("a never-paid registration with no billing date awaits its first payment and is not Pending", () => {
  const now = new Date("2026-12-24T12:00:00+05:00");
  const prospect: RegisterOrder = {
    owedMonth: null,
    createdAt: now, countryName: "Pakistan", phoneE164: "+920000000000", plan: "MONTHLY", method: "JAZZCASH", currency: "PKR",
    amountMinor: 300000, paidMinor: 0, refundedMinor: 0, paidCount: 0, pricingVersion: "v1", paymentState: "UNPAID", enrolmentState: "PENDING",
    nextBillingAt: null, cancelledAt: null, accessEndsAt: null, leftType: null, leftReason: null, hasMonthlyPlan: false, user: { fullName: "Test", email: "test@example.test" }, events: [],
  };
  const bucket = (over: Partial<RegisterOrder> = {}) => feeStatusBucket(registerFeeStatus({ ...prospect, ...over }, now));
  assert.equal(registerFeeStatus(prospect, now), "Awaiting first payment");
  assert.equal(bucket(), null);
  assert.equal(bucket({ method: "STRIPE", hasMonthlyPlan: true }), null);
  // Still counted: a billing date, a paid month, or a declined card.
  assert.equal(bucket({ nextBillingAt: new Date("2027-01-07T00:00:00+05:00") }), "PENDING");
  assert.equal(bucket({ paidCount: 1, paidMinor: 300000 }), "PENDING");
  assert.equal(bucket({ method: "STRIPE", paymentState: "FAILED" }), "PENDING");
  // Attempts read as before.
  assert.equal(registerFeeStatus({ ...prospect, paymentState: "AWAITING_REVIEW" }, now), "Receipt under review");
  assert.equal(registerFeeStatus({ ...prospect, paymentState: "PROCESSING" }, now), "Processing");
  // An open "pay later" grant is still Expected.
  assert.equal(bucket({ graceAccessUntil: new Date("2026-12-31T23:59:59+05:00") }), "EXPECTED");
});

test("Pending vs Expected: Stripe in GBP, manual per currency, committed list soonest first", () => {
  const result = pendingExpected([
    { name: "A", method: "STRIPE", currency: "USD", feeMinor: 1270, status: "December pending" },
    { name: "B", method: "JAZZCASH", currency: "PKR", feeMinor: 500000, status: "Card declined" },
    { name: "C", method: "BANK_TRANSFER", currency: "PKR", feeMinor: 250000, status: "December pending - access granted to 9 Jan 2027" },
    { name: "D", method: "STRIPE", currency: "GBP", feeMinor: 2999, status: "December pending - access granted to 2 Jan 2027" },
    { name: "E", method: "STRIPE", currency: "GBP", feeMinor: 2999, status: "Up to date" },
  ], DEFAULT_FX_RATES);
  assert.equal(result.pending.students, 2);
  assert.equal(result.pending.stripeGbpPence, 1000);
  assert.deepEqual(result.pending.manual, [{ currency: "PKR", amountMinor: 500000 }]);
  assert.equal(result.expected.students, 2);
  assert.equal(result.expected.stripeGbpPence, 2999);
  assert.deepEqual(result.committed.map(row => [row.name, row.committedOn]), [["D", "2 Jan 2027"], ["C", "9 Jan 2027"]]);
});

test("the partner line: a paid remittance counts as received and recognised; it is always shown", () => {
  const empty = financeMonthTotals("2026-12", [], [], DEFAULT_FX_RATES);
  assert.deepEqual(empty.accounts.map(item => item.account), ["STRIPE", "AREEJ", "PARTNER"]);
  const result = financeMonthTotals("2026-11", [{ account: "PARTNER", currency: "PKR", amountMinor: 4270000, month: "2026-11", annual: false }], [], DEFAULT_FX_RATES);
  const partner = result.accounts.find(item => item.account === "PARTNER")!;
  assert.equal(partner.currencies[0].cashMinor, 4270000);
  assert.equal(partner.currencies[0].recognisedMinor, 4270000);
  assert.equal(result.gbp.recognised, toGbpPence(4270000, "PKR", DEFAULT_FX_RATES));
});

test("teacher split: 70% of recognised less refunds less expenses; no advance enters it", async () => {
  const { teacherSplit } = await import("../lib/sirah/finance");
  const split = teacherSplit({ recognisedGbp: 110000, refundsGbp: 10000, expensesGbp: 20000, percent: 70 });
  assert.deepEqual(split, { recognisedGbp: 110000, refundsGbp: 10000, expensesGbp: 20000, netGbp: 80000, percent: 70, otherPercent: 30, shareGbp: 56000, otherShareGbp: 24000 });
  const loss = teacherSplit({ recognisedGbp: 10000, refundsGbp: 32389, expensesGbp: 0, percent: 70 });
  assert.equal(loss.netGbp, -22389);
  assert.equal(loss.shareGbp, 0);
  assert.equal(loss.otherShareGbp, 0);
  assert.throws(() => teacherSplit({ recognisedGbp: 1, refundsGbp: 0, expensesGbp: 0, percent: 120 }));
});

test("at a glance: net is collected less refunds less expenses in full; coming later adds the partner share due", async () => {
  const { financeGlance } = await import("../lib/sirah/finance");
  const input = {
    label: "December 2026", collectedGbp: 100000, refundsGbp: 5000, rates: DEFAULT_FX_RATES,
    expenses: [{ currency: "GBP", amountMinor: 2000, category: "OPERATING" }, { currency: "PKR", amountMinor: 370000, category: "TEACHER_PAY" }, { currency: "XYZ", amountMinor: 9, category: "OPERATING" }],
    owed: { pending: { students: 2, gbpPence: 3000 }, comingLater: { students: 1, gbpPence: 2000 } },
    partnerDue: { dueGbpPence: 6243, partners: ["Partner A"] },
  };
  assert.deepEqual(financeGlance(input), {
    monthName: "December", collectedGbp: 100000, refundsGbp: 5000, expensesGbp: 3000, operatingGbp: 2000, teacherPayGbp: 1000, netGbp: 92000,
    pending: { students: 2, gbpPence: 3000 },
    comingLater: { students: 1, gbpPence: 8243, studentsGbpPence: 2000, partnerGbpPence: 6243, partners: ["Partner A"] },
    unconverted: ["XYZ"],
  });
  // Nothing due from the partner: they are not named. A month can end below zero.
  const settled = financeGlance({ ...input, collectedGbp: 0, partnerDue: { dueGbpPence: 0, partners: ["Partner A"] } });
  assert.deepEqual(settled.comingLater, { students: 1, gbpPence: 2000, studentsGbpPence: 2000, partnerGbpPence: 0, partners: [] });
  assert.equal(settled.netGbp, -8000);
});

test("at a glance: unpaid with an open pay-later date is coming later, other unpaid is pending, paid is neither", () => {
  const result = monthOwed([
    { currency: "GBP", feeMinor: 2000, unpaid: true, deferred: false },
    { currency: "USD", feeMinor: 1270, unpaid: true, deferred: false },
    { currency: "PKR", feeMinor: 740000, unpaid: true, deferred: true },
    { currency: "GBP", feeMinor: 5000, unpaid: false, deferred: true },
    { currency: "GBP", feeMinor: 5000, unpaid: false, deferred: false },
    { currency: "XYZ", feeMinor: 100, unpaid: true, deferred: false },
  ], DEFAULT_FX_RATES);
  assert.deepEqual(result.pending, { students: 3, gbpPence: 3000 });
  assert.deepEqual(result.comingLater, { students: 1, gbpPence: 2000 });
  assert.deepEqual(result.unconverted, ["XYZ"]);
});

test("partner share due: TGA's share less PAID remittances for the month, in GBP, never below zero", () => {
  // December: TGA share PKR 23,100 (70% of 33,000), nothing remitted: all of it is due, about £62.
  const none = partnerShareDue([{ currency: "PKR", amountMinor: 2310000 }], [], DEFAULT_FX_RATES);
  assert.equal(none.dueGbpPence, 6243);
  // Remitted in full: nothing left to come, so no double counting with "Received this month".
  assert.equal(partnerShareDue([{ currency: "PKR", amountMinor: 2310000 }], [{ currency: "PKR", amountMinor: 2310000 }], DEFAULT_FX_RATES).dueGbpPence, 0);
  // Part remitted, and an over-remittance never goes negative.
  assert.equal(partnerShareDue([{ currency: "PKR", amountMinor: 2310000 }], [{ currency: "PKR", amountMinor: 1110000 }], DEFAULT_FX_RATES).dueGbpPence, 3243);
  assert.equal(partnerShareDue([{ currency: "PKR", amountMinor: 370000 }], [{ currency: "GBP", amountMinor: 5000 }], DEFAULT_FX_RATES).dueGbpPence, 0);
  assert.deepEqual(partnerShareDue([{ currency: "XYZ", amountMinor: 1 }], [], DEFAULT_FX_RATES).unconverted, ["XYZ"]);
});

test("paid cycles follow the payment sequence, not the payment date", () => {
  const cycle = { billingDay: 7, graceDay: 15 };
  // Joined 20 Nov 2026: first due 7 Dec, so the first payment covers November.
  const order = { cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: new Date("2026-12-06T19:00:00Z") };
  const joined = new Date("2026-11-20T10:00:00Z");
  // December's fee paid early, on 30 Nov (inside November's window): still December's.
  const early = paidCycles(order, [joined, new Date("2026-11-30T10:00:00Z")], cycle)!;
  assert.deepEqual(early, { firstCycle: "2026-11", paidThrough: "2026-12", lastOwed: "2027-10" });
  assert.equal(cyclePaid(early, "2026-11"), true);
  assert.equal(cyclePaid(early, "2026-12"), true);
  assert.equal(cyclePaid(early, "2027-01"), false);
  // Only the joining payment: November paid, December not, whatever the date now.
  const once = paidCycles(order, [joined], cycle)!;
  assert.equal(cyclePaid(once, "2026-11"), true);
  assert.equal(cyclePaid(once, "2026-12"), false);
  assert.equal(cyclePaid(once, "2026-10"), false);
  // No payments: no paid cycles.
  assert.equal(paidCycles(order, [], cycle), null);
  assert.equal(cyclePaid(null, "2026-11"), false);
});

test("an order without its own cycle is anchored on its first payment; twelve payments at most", () => {
  const cycle = { billingDay: 7, graceDay: 15 };
  // Legacy: first paid 5 Nov 2026 (Pakistan time) pays for the month it is made in, November.
  const legacy = paidCycles({}, [new Date("2026-11-05T10:00:00Z"), new Date("2026-12-08T10:00:00Z")], cycle)!;
  assert.equal(legacy.firstCycle, "2026-11");
  assert.equal(legacy.paidThrough, "2026-12");
  const many = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 10 + i, 8)));
  assert.equal(paidCycles({}, many, cycle)!.paidThrough, "2027-10");
});


test("the first cycle is the month the student started, not the month before the first renewal", () => {
  const cycle = { billingDay: 7, graceDay: 15 };
  // A late-November joiner still on the old 15-day rule: first renewal 7 January 2027.
  const oldRule = { cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: new Date("2027-01-06T19:00:00Z"), programmeStart: new Date("2026-11-25T10:00:00Z") };
  const once = paidCycles(oldRule, [new Date("2026-11-25T10:00:00Z")], cycle)!;
  assert.equal(once.firstCycle, "2026-11");
  assert.equal(cyclePaid(once, "2026-11"), true);
  assert.equal(cyclePaid(once, "2026-12"), false);
  // Started on 3 November (before the billing day): billing bills them from 7 December, so the first payment is November's.
  assert.equal(paidCycles({ ...oldRule, programmeStart: new Date("2026-11-03T10:00:00Z") }, [new Date("2026-11-03T10:00:00Z")], cycle)!.firstCycle, "2026-11");
  // Without a programme start, the first payment is the start.
  assert.equal(paidCycles({ ...oldRule, programmeStart: null }, [new Date("2026-12-10T10:00:00Z"), new Date("2026-11-20T10:00:00Z")], cycle)!.firstCycle, "2026-11");
});

test("expense categories: an unknown stored value counts as Operating", async () => {
  const { expenseCategory } = await import("../lib/sirah/finance");
  assert.equal(expenseCategory("TEACHER_PAY"), "TEACHER_PAY");
  assert.equal(expenseCategory("OPERATING"), "OPERATING");
  assert.equal(expenseCategory("something else"), "OPERATING");
});

test("the monthly statement and its month-over-month differences add up", async () => {
  const { compareStatements, financeGlance, financeStatement } = await import("../lib/sirah/finance");
  const month = (label: string, over: { collected: number; pending: number; later: number; due: number; remitted: number; refunds: number; operating: number; pay: number }) => financeStatement({
    glance: financeGlance({
      label, collectedGbp: over.collected, refundsGbp: over.refunds, rates: DEFAULT_FX_RATES,
      expenses: [{ currency: "GBP", amountMinor: over.operating, category: "OPERATING" }, { currency: "GBP", amountMinor: over.pay, category: "TEACHER_PAY" }],
      owed: { pending: { students: 1, gbpPence: over.pending }, comingLater: { students: 1, gbpPence: over.later } },
      partnerDue: { dueGbpPence: over.due, partners: ["Partner A"] },
    }),
    collectedStudents: 3, partnerRemittedGbp: over.remitted, partners: ["Partner A"],
  });
  const december = month("December 2026", { collected: 8000, pending: 1000, later: 500, due: 6243, remitted: 0, refunds: 300, operating: 1200, pay: 5000 });
  const november = month("November 2026", { collected: 10000, pending: 0, later: 0, due: 0, remitted: 11541, refunds: 0, operating: 1000, pay: 7000 });
  assert.equal(december.grossGbp, 15743);
  assert.equal(december.netBeforeTeacherGbp, 14243);
  assert.equal(december.tgaNetGbp, 9243);
  assert.equal(november.partnerGbp, 11541, "a remitted share stays in Gross");
  const { lines, grossChange } = compareStatements(
    { statement: december, students: [{ id: "stays", gbpPence: 4001 }, { id: "fee", gbpPence: 2500 }, { id: "new", gbpPence: 3000 }] },
    { statement: november, students: [{ id: "stays", gbpPence: 4001 }, { id: "fee", gbpPence: 2000 }, { id: "gone", gbpPence: 4000 }] },
  );
  assert.deepEqual(lines.operating, { current: -1200, previous: -1000, difference: -200 });
  assert.deepEqual(lines.teacherPay, { current: -5000, previous: -7000, difference: 2000 });
  assert.equal(lines.gross.difference + lines.refunds.difference + lines.operating.difference, lines.netBeforeTeacher.difference);
  assert.equal(lines.netBeforeTeacher.difference + lines.teacherPay.difference, lines.tgaNet.difference);
  assert.deepEqual(grossChange.joined, { students: 1, gbpPence: 3000 });
  assert.deepEqual(grossChange.left, { students: 1, gbpPence: 4000 });
  assert.equal(grossChange.partnerGbp, 6243 - 11541);
  // The parts always add up to the Gross difference: a changed fee is its own part.
  assert.equal(grossChange.feeChangeGbp, 500);
  assert.equal(grossChange.partnerGbp + grossChange.joined.gbpPence - grossChange.left.gbpPence + grossChange.feeChangeGbp, lines.gross.difference);
});

test("a partner paying what was due does not change Gross", async () => {
  const { financeGlance, financeStatement } = await import("../lib/sirah/finance");
  const gross = (remitted: number) => {
    const partnerDue = { ...partnerShareDue([{ currency: "GBP", amountMinor: 6000 }], remitted ? [{ currency: "GBP", amountMinor: remitted }] : [], DEFAULT_FX_RATES), partners: ["Partner A"] };
    const none = { students: 0, gbpPence: 0 };
    return financeStatement({ glance: financeGlance({ label: "December 2026", collectedGbp: 1000, refundsGbp: 0, expenses: [], owed: { pending: none, comingLater: none }, partnerDue, rates: DEFAULT_FX_RATES }), collectedStudents: 1, partnerRemittedGbp: partnerDue.remittedGbpPence, partners: [] }).grossGbp;
  };
  assert.equal(gross(0), 7000);
  assert.equal(gross(2500), 7000);
  assert.equal(gross(6000), 7000);
});
