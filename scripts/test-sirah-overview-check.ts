/** sirah:overview-debug says "All agree." only when it is true, names no one,
 * and writes nothing. In-memory database only. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, beforeEach, test } from "node:test";
import { defaults, installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";

installFakePrisma();
const pk = (iso: string) => new Date(`${iso}+05:00`);
const NOW = pk("2026-12-31T12:00:00"), DEC_7 = pk("2026-12-07T00:00:00"), JAN_7 = pk("2027-01-07T00:00:00");

let check: typeof import("../services/sirah-integrity.service").checkSirahOverview;
before(async () => { ({ checkSirahOverview: check } = await import("../services/sirah-integrity.service")); });

let courseId = "", next = 0;
/** A manual monthly student who has paid December, unless overridden, with one
 * payment event for each month in paidCount, then `lastEvent` if it is not one. */
function student(overrides: Row = {}, lastEvent = "") {
  const user = { id: randomUUID(), fullName: "Private Name", email: "private@example.test" };
  table("user").push(user);
  const row: Row = {
    ...defaults.sirahOrder, id: randomUUID(), userId: user.id, courseId, reference: `REF-${++next}`,
    plan: "MONTHLY", method: "JAZZCASH", currency: "PKR", amountMinor: 300000, totalMinor: 3600000, pricingVersion: "v",
    paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 2, nextBillingAt: JAN_7, partnerCode: null, isTest: false,
    graceAccessUntil: null, graceAccessReason: null, paymentPlan: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null,
    createdAt: pk("2026-11-01T00:00:00"), updatedAt: NOW, ...overrides,
  };
  table("sirahOrder").push(row);
  const event = (kind: string, createdAt: Date) => table("sirahPaymentEvent").push({ id: randomUUID(), orderId: row.id, kind, provider: row.method, amountMinor: 0, currency: "PKR", createdAt });
  for (let i = 0; i < Number(row.paidCount); i++) event(i ? "RENEWAL" : "FIRST", new Date(pk("2026-11-07T12:00:00").getTime() + i * 86400000));
  if (lastEvent) event(lastEvent, pk("2026-12-07T12:00:00"));
  return row.reference as string;
}
const stopped = { cancelledAt: pk("2026-12-20T00:00:00"), nextBillingAt: null };
const unpaid = { enrolmentState: "PENDING", paymentState: "UNPAID", nextBillingAt: DEC_7 };

beforeEach(() => {
  tables.clear();
  next = 0;
  courseId = randomUUID();
  table("course").push({ id: courseId, slug: SIRAH_SLUG });
  // One of every ordinary shape: 5 Active, 4 Pending, 4 Left.
  student();
  student({ method: "STRIPE", ...stopped, accessEndsAt: JAN_7 }); // no future payments, paid access still open
  student({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, plan: "ANNUAL", method: null, paymentState: "UNPAID", paidCount: 0, nextBillingAt: null });
  student({ ...unpaid, graceAccessUntil: JAN_7 });
  student({ plan: "ANNUAL", nextBillingAt: null });
  student(unpaid);
  student({ ...unpaid, paidCount: 0, nextBillingAt: null });
  student({ method: "STRIPE", enrolmentState: "PENDING", paymentState: "FAILED" }, "FAILED");
  student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "FAILED" }, "FAILED");
  student({ ...stopped, enrolmentState: "CANCELLED" });
  student({ ...stopped, enrolmentState: "CANCELLED", leftType: "LEFT_BY_CHOICE" });
  student({ ...stopped, enrolmentState: "CANCELLED", leftReason: "Moved away" });
  student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "FAILED", leftType: "REMOVED_BY_TGA" }, "FAILED");
  // Not counted.
  student({ excludedAt: NOW }); student({ archivedAt: NOW }); student({ partnerCode: "partner" });
});

/** Reading an unused table registers it empty in the stand-in, which is no write. */
const snapshot = () => JSON.stringify([...tables].filter(([, rows]) => rows.length));

async function run() {
  const stored = snapshot();
  const { ok, failed, report: text } = await check(NOW);
  assert.equal(ok, failed === 0);
  assert.equal(snapshot(), stored, "nothing is written");
  assert.ok(!/Private Name|private@/.test(text), "no names or emails");
  assert.equal(ok, text.endsWith("\nAll agree."));
  return { ok, text };
}

test("every ordinary shape agrees, and the groups add up", async () => {
  const { ok, text } = await run();
  assert.ok(ok, text);
  assert.match(text, /Total = Active \+ Pending \+ Left: 5 \+ 4 \+ 4 = 13/);
  assert.match(text, /Pending = manual \+ Stripe: 2 \+ 2 = 4/);
});

test("a student removed after no response counts as left under that reason", async () => {
  student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "FAILED", leftType: "NO_RESPONSE" }, "FAILED");
  const { ok, text } = await run();
  assert.ok(ok, text);
  assert.match(text, /Total = Active \+ Pending \+ Left: 5 \+ 4 \+ 5 = 14/);
  assert.match(text, /Left, NO_RESPONSE\D*1/);
});

test("healthy records never fail a check", async () => {
  const cycle = { cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: DEC_7 };
  // Left by choice while the month they paid for is still running.
  const leaving = student({ ...stopped, accessEndsAt: JAN_7, leftType: "LEFT_BY_CHOICE" });
  // Approved as free once, now paying a real fee with three real payments.
  const paying = student({ paidCount: 3, amountMinor: 350000, nextBillingAt: pk("2027-02-07T00:00:00") });
  table("sirahScholarshipApplication").push({ id: "app", orderId: table("sirahOrder").at(-1)!.id, status: "APPROVED", approvedFeeMinor: 0 });
  // Approved from a payment plan: the money is in the ledger, so no event and no count.
  student({ paidCount: 0, nextBillingAt: null, enrolmentState: "ACTIVE", graceAccessUntil: JAN_7 });
  table("sirahLedgerPayment").push({ id: "ledger", orderId: table("sirahOrder").at(-1)!.id, currency: "PKR", amountMinor: 300000, method: "JAZZCASH", receivedAt: NOW });
  // A free place whose paid count was cleared, or whose status reads paid.
  const free = { pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, plan: "ANNUAL", method: null, nextBillingAt: null };
  student({ ...free, paidCount: 0 }, "FIRST");
  // A first checkout failed, was abandoned, and staff then cancelled the sign-up.
  student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "UNPAID", paidCount: 0 }, "FAILED");
  // Partly refunded, all twelve months paid, payments stopped after paying December.
  student({ refundedMinor: 1000 }, "REFUND");
  student({ paidCount: 12, nextBillingAt: null, ...cycle });
  student({ method: "STRIPE", ...stopped, ...cycle, paidCount: 2, accessEndsAt: JAN_7 });
  const { ok, text } = await run();
  assert.ok(ok, text);
  assert.match(text, new RegExp(`has not run out yet:\\n    ${leaving}  `));
  assert.ok(!text.includes(paying), "a paying student is not mentioned at all");
});

test("each kind of bad record is named", async () => {
  const expected: [string, string][] = [
    ["Marked paid, with no payment on record", student({ paidCount: 0 })],
    ["No fee, but not stored as a full scholarship", student({ ...unpaid, paidCount: 0, amountMinor: 0, nextBillingAt: null })],
    ["Old card subscription still attached", student({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, method: "STRIPE", providerSubscriptionId: "sub_1" })],
  ];
  const wrongCount = student();
  table("sirahOrder").at(-1)!.paidCount = 3;
  const { ok, text } = await run();
  assert.equal(ok, false);
  for (const [title, reference] of [...expected, ["Paid count differs from the payments recorded", wrongCount]])
    assert.match(text, new RegExp(`PROBLEM   ${title}: 1\\. [^\\n]*\\n +${reference}  `));
});

test("the daily endpoint needs the secret, and answers without naming a record", async () => {
  process.env.ADMIN_API_TOKEN = "test-token";
  const { POST } = await import("../app/api/internal/sirah/integrity/route");
  const call = (token?: string) => POST(new Request("https://example.test/api", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} }));
  assert.equal((await call()).status, 401);
  assert.equal((await call("wrong")).status, 401);
  const reference = student({ paidCount: 0 });
  const logged: string[] = [], original = console.error;
  console.error = (text: string) => { logged.push(text); };
  const response = await call("test-token").finally(() => { console.error = original; });
  assert.equal(response.status, 409);
  const body = await response.text();
  assert.ok(!body.includes("REF-"), body);
  assert.ok(logged.join().includes(reference));
});

test("paid up but shut out: in no group, shown as To check, never as Pending", async () => {
  const lockedOut = student({ accessEndsAt: DEC_7 }); // paid to January
  student({ enrolmentState: "PENDING", paymentState: "REFUNDED", nextBillingAt: null }); // refunded, owes nothing
  const { ok, text } = await run();
  assert.equal(ok, false);
  assert.match(text, new RegExp(`In no group: 2[^]*${lockedOut}  `));
  assert.match(text, /ok        Pending: 4/);
  assert.match(text, /MISMATCH  Total = Active \+ Pending \+ Left: 5 \+ 4 \+ 4 = 13, but the card shows 15/);
});

test("moved from a paying plan to a full scholarship: Active, owes nothing, and is named", async () => {
  const cycle = { cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: DEC_7 };
  const moved = student({ ...unpaid, ...cycle, paidCount: 1, accessEndsAt: pk("2026-12-16T00:00:00"), pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 });
  const { ok, text } = await run();
  assert.ok(ok, text);
  assert.match(text, /Total = Active \+ Pending \+ Left: 6 \+ 4 \+ 4 = 14/);
  assert.match(text, new RegExp(`earlier paying plan that can be tidied:\\n    ${moved}  MONTHLY`));
});

test("a free place closed after an old card subscription is pointed out, one staff cancelled is not", async () => {
  const free = { ...stopped, enrolmentState: "CANCELLED", pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 };
  const card = student({ ...free, method: "STRIPE", providerSubscriptionId: "sub_1" }), staff = student(free);
  const { ok, text } = await run();
  assert.ok(ok, text);
  assert.ok(text.includes(card) && !text.includes(staff));
});

test("the Pending card opens exactly the students it counts, never a paid one on a plan", async () => {
  const { sirahAdminOrderWhere } = await import("../services/sirah-admin.service");
  const { prisma } = await import("../lib/prisma");
  // Payment received, active, December paid on a ledger plan while the order's own dates have lapsed.
  const paid = student({ paidCount: 1, accessEndsAt: DEC_7, nextBillingAt: DEC_7, programmeEnd: pk("2027-11-07T00:00:00") });
  const order = table("sirahOrder").at(-1)!;
  table("sirahPaymentPlan").push({ id: "plan", orderId: order.id, firstDueAt: new Date("2026-12-07T00:00:00Z"), billingDay: 7, monthlyMinor: 300000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
  table("sirahPaymentPeriod").push({ id: "period", planId: "plan", periodMonth: "2026-12", dueAt: new Date("2026-12-07T00:00:00Z"), amountMinor: 300000, arrearsPartMinor: 0 });
  table("sirahLedgerPayment").push({ id: "payment", periodId: "period", orderId: order.id, currency: "PKR", amountMinor: 300000, method: "JAZZCASH", receivedAt: new Date("2026-12-07T00:00:00Z") });
  const pending = async () => {
    const { where } = await sirahAdminOrderWhere(new URLSearchParams("enrolment=OWES_NO_ACCESS&partner=direct"), "view", NOW);
    return (await prisma.sirahOrder.findMany({ where })).map((row) => row.reference).sort();
  };
  const listed = await pending();
  assert.equal(listed.length, 4);
  assert.ok(!listed.includes(paid));
  // The month unpaid on the plan: locked out and owing, so listed and counted.
  table("sirahLedgerPayment").length = 0;
  assert.ok((await pending()).includes(paid));
  assert.match((await run()).text, /ok        Pending: 5/);
});

/** Paid November only, on a record from before the cohort cycle. */
const legacy = { paidCount: 1, programmeStart: pk("2026-11-20T10:00:00"), programmeEnd: pk("2027-11-20T10:00:00") };
const badgeOf = async (reference: string, at = NOW) => {
  const { listSirahAdmin } = await import("../services/sirah-admin.service");
  const { sirahMonthPill } = await import("../lib/sirah/month-owing");
  const { rows } = await listSirahAdmin(new URLSearchParams({ partner: "direct" }));
  const row = rows.find((item) => item.reference === reference)!;
  const { sirahOwedMonths, sirahPlanPaidTo } = await import("../services/sirah-paid-through.service");
  const start = at < JAN_7 ? DEC_7 : JAN_7;
  const owedMonth = (await sirahOwedMonths({ id: row.id }, start, at)).get(row.id) ?? null;
  const planPaidTo = (await sirahPlanPaidTo({ id: row.id }, start, at)).get(row.id) ?? null;
  return sirahMonthPill({ ...row, owedMonth, planPaidTo }, { name: at < JAN_7 ? "December" : "January", start }, at);
};

test("an older manual monthly record that paid November only owes December everywhere", async () => {
  const { sirahAdminOrderWhere } = await import("../services/sirah-admin.service");
  const { sirahOverviewCounts } = await import("../services/sirah-group.service");
  const { sirahFeeMonthRows } = await import("../services/sirah-fee-month.service");
  const { prisma } = await import("../lib/prisma");
  const before = await sirahOverviewCounts(DEC_7, "direct", NOW);
  // Marked PAID with a due date ahead, or with none at all: both used to read "Paid".
  const lapsed = student({ ...legacy, nextBillingAt: null });
  const graced = student({ ...legacy, nextBillingAt: null, graceAccessUntil: JAN_7 });
  const open = student({ ...legacy, programmeStart: pk("2026-11-30T23:00:00"), accessEndsAt: JAN_7, nextBillingAt: JAN_7 });
  for (const reference of [lapsed, graced, open]) assert.deepEqual(await badgeOf(reference), { paid: false, label: "December pending" }, reference);

  const after = await sirahOverviewCounts(DEC_7, "direct", NOW);
  assert.equal(after.accessPaid, before.accessPaid, "none is December paid");
  assert.equal(after.accessPayLater, before.accessPayLater + 1);
  assert.equal(after.owesNoAccess + after.accessDue, before.owesNoAccess + before.accessDue + 2);
  assert.equal(after.pendingThisMonth, before.pendingThisMonth + 3);
  assert.equal(after.paidThisMonth, before.paidThisMonth);
  const listed = async (query: string) => (await prisma.sirahOrder.findMany({ where: (await sirahAdminOrderWhere(new URLSearchParams(`${query}&partner=direct`), "view", NOW)).where })).map((row) => row.reference);
  const [monthPending, noAccess] = [await listed("payment=MONTH_PENDING"), await listed("enrolment=OWES_NO_ACCESS")];
  assert.ok([lapsed, graced, open].every((reference) => monthPending.includes(reference)));
  assert.ok(noAccess.includes(lapsed) && !noAccess.includes(graced));
  const lines = (await sirahFeeMonthRows(NOW)).rows.filter(({ order }) => [lapsed, graced, open].includes(order.reference));
  assert.deepEqual(lines.map(({ line }) => line.paid), [false, false, false], "their fee is outstanding, not collected");

  const { ok, text } = await run();
  assert.ok(ok, text);
  assert.match(text, new RegExp(`${lapsed}  paid through November 2026, badge "December pending", Pending, older record`));
  assert.match(text, /on older records with no cohort cycle +3/);
});

test("who the paid-through rule leaves alone: paid ahead, free, card subscription, left, never paid, converted", async () => {
  const { sirahOwedMonths } = await import("../services/sirah-paid-through.service");
  const cycle = { cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: DEC_7 };
  const none = { ...legacy, programmeStart: null, nextBillingAt: null };
  student({ ...legacy, paidCount: 3, nextBillingAt: pk("2027-02-07T00:00:00") }); // through January
  student({ ...legacy, pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 });
  student({ ...legacy, method: "STRIPE", providerSubscriptionId: "sub_1" });
  student({ ...legacy, ...stopped, enrolmentState: "CANCELLED", leftType: "LEFT_BY_CHOICE" });
  student({ ...none, paidCount: 0, paymentState: "UNPAID", enrolmentState: "PENDING" });
  student({ ...none, paidCount: 0 });
  student({ ...legacy, pricingVersion: "converted-paying-v1" });
  student({ ...legacy, plan: "ANNUAL" });
  student({ ...legacy, paymentState: "REFUNDED" });
  const owed = await sirahOwedMonths({}, DEC_7, NOW);
  const references = () => table("sirahOrder").filter((row) => owed.has(row.id as string)).map((row) => row.reference);
  assert.deepEqual(references(), []);
  // On the cohort cycle the same rule applies, and a missing start uses the first payment.
  student({ ...legacy, ...cycle, nextBillingAt: JAN_7 }); student(none);
  assert.equal((await sirahOwedMonths({}, DEC_7, NOW)).size, 2);
  // Paid December, then the year is over: nothing further is owed.
  assert.equal((await sirahOwedMonths({}, pk("2027-11-07T00:00:00"), NOW)).size, 0);
});

test("December paid on a staff payment plan is not owed, though the paid count still says one", async () => {
  const { sirahOwedMonths } = await import("../services/sirah-paid-through.service");
  student({ ...legacy, nextBillingAt: null });
  const order = table("sirahOrder").at(-1)!;
  table("sirahPaymentPlan").push({ id: "plan", orderId: order.id, firstDueAt: new Date("2026-11-20T00:00:00Z"), billingDay: 20, monthlyMinor: 300000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
  assert.equal((await sirahOwedMonths({}, DEC_7, NOW)).get(order.id as string), "December");
  table("sirahPaymentPeriod").push({ id: "period", planId: "plan", periodMonth: "2026-12", dueAt: new Date("2026-12-20T00:00:00Z"), amountMinor: 300000, arrearsPartMinor: 0 });
  table("sirahLedgerPayment").push({ id: "part", periodId: "period", orderId: order.id, currency: "PKR", amountMinor: 100000, method: "JAZZCASH", receivedAt: NOW });
  assert.equal((await sirahOwedMonths({}, DEC_7, NOW)).size, 1, "part paid still owes");
  table("sirahLedgerPayment").push({ id: "rest", periodId: "period", orderId: order.id, currency: "PKR", amountMinor: 200000, method: "JAZZCASH", receivedAt: NOW });
  assert.equal((await sirahOwedMonths({}, DEC_7, NOW)).size, 0);
});

/** A plan student whose own record still says December is due, with these plan
 * months ("2026-12": minor units paid of 300000). */
function onPlan(months: Record<string, number>, overrides: Row = {}) {
  const reference = student({ ...legacy, nextBillingAt: DEC_7, accessEndsAt: DEC_7, ...overrides });
  const order = table("sirahOrder").at(-1)!, id = `plan-${reference}`;
  delete order.paymentPlan; // read from the plan table, as the real relation is
  table("sirahPaymentPlan").push({ id, orderId: order.id, firstDueAt: new Date("2026-11-07T00:00:00Z"), billingDay: 7, monthlyMinor: 300000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
  for (const [periodMonth, amountMinor] of Object.entries(months)) {
    table("sirahPaymentPeriod").push({ id: `${id}-${periodMonth}`, planId: id, periodMonth, dueAt: new Date(`${periodMonth}-07T00:00:00Z`), amountMinor: 300000, arrearsPartMinor: 0 });
    if (amountMinor) table("sirahLedgerPayment").push({ id: `${id}-${periodMonth}-paid`, periodId: `${id}-${periodMonth}`, orderId: order.id, currency: "PKR", amountMinor, method: "JAZZCASH", receivedAt: new Date("2026-12-08T00:00:00Z") });
  }
  return reference;
}

test("paying December on the plan clears December pending everywhere; still owing it does not", async () => {
  const { sirahAdminOrderWhere } = await import("../services/sirah-admin.service");
  const { sirahOverviewCounts } = await import("../services/sirah-group.service");
  const { sirahFeeMonthRows } = await import("../services/sirah-fee-month.service");
  const { canAccessSirahWithPlan } = await import("../services/sirah-plan-access.service");
  const { prisma } = await import("../lib/prisma");
  const before = await sirahOverviewCounts(DEC_7, "direct", NOW);
  const paid = onPlan({ "2026-11": 300000, "2026-12": 300000 });
  const paidOrder = table("sirahOrder").at(-1)! as unknown as Parameters<typeof canAccessSirahWithPlan>[0];
  const arrears = onPlan({ "2026-11": 0, "2026-12": 300000 }); // November is arrears on the plan
  const part = onPlan({ "2026-11": 300000, "2026-12": 100000 });
  const unpaid = onPlan({ "2026-11": 300000, "2026-12": 0 });

  for (const reference of [paid, arrears]) assert.deepEqual(await badgeOf(reference), { paid: true }, reference);
  for (const reference of [part, unpaid]) assert.deepEqual(await badgeOf(reference), { paid: false, label: "December pending" }, reference);
  assert.ok(await canAccessSirahWithPlan(paidOrder, NOW), "access was already open");

  const after = await sirahOverviewCounts(DEC_7, "direct", NOW);
  assert.equal(after.pendingThisMonth, before.pendingThisMonth + 2);
  assert.equal(after.paidThisMonth, before.paidThisMonth + 2);
  assert.equal(after.accessPaid, before.accessPaid + 2);
  const { where } = await sirahAdminOrderWhere(new URLSearchParams("payment=MONTH_PENDING&partner=direct"), "view", NOW);
  const listed = (await prisma.sirahOrder.findMany({ where })).map((row) => row.reference);
  assert.deepEqual([paid, arrears, part, unpaid].map((reference) => listed.includes(reference)), [false, false, true, true]);
  const lines = new Map((await sirahFeeMonthRows(NOW)).rows.map(({ order, line }) => [order.reference, line.paid]));
  assert.deepEqual([paid, arrears, part, unpaid].map((reference) => lines.get(reference)), [true, true, false, false]);
  const { ok, text } = await run();
  assert.ok(ok, text);
});

test("a plan paid for December reads January pending from the next billing day, not December", async () => {
  const reference = onPlan({ "2026-11": 300000, "2026-12": 300000 });
  assert.deepEqual(await badgeOf(reference, pk("2027-01-06T12:00:00")), { paid: true });
  assert.deepEqual(await badgeOf(reference, pk("2027-01-08T12:00:00")), { paid: false, label: "January pending" });
});

test("January paid on the plan does not clear a December still owed", async () => {
  const reference = onPlan({ "2026-11": 300000, "2026-12": 0, "2027-01": 300000 });
  for (const at of [NOW, pk("2027-01-03T12:00:00")]) assert.deepEqual(await badgeOf(reference, at), { paid: false, label: "December pending" });
});

test("a receipt under review on a plan month already paid shows its state, without a month pending", async () => {
  const settled = onPlan({ "2026-11": 300000, "2026-12": 300000 }, { paymentState: "AWAITING_REVIEW" });
  const owing = onPlan({ "2026-11": 300000, "2026-12": 0 }, { paymentState: "AWAITING_REVIEW" });
  assert.equal(await badgeOf(settled), null, "the pill falls back to the payment state");
  assert.equal((await badgeOf(owing))?.paid, false);
});

test("a student in the wrong group is named even when Stripe's failure is only in the payment history", async () => {
  const reference = student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "UNPAID" }, "FAILED");
  const { ok, text } = await run();
  assert.equal(ok, false);
  assert.match(text, new RegExp(`${reference}  independent Pending, Overview Left`));
});
