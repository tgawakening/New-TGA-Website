/* Plans on the sign-up day moved to the cohort billing day: dates only, access
 * and standing from the site's own rules, all or nothing. In-memory database.
 *   npm run test:sirah-reanchor-plans */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, beforeEach, test } from "node:test";
import { defaults, installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
import { DEFAULT_SIRAH_CYCLE as C, startCycle } from "../lib/sirah/billing-cycle";
import { SIRAH_BATCH, SIRAH_SLUG } from "../lib/sirah/catalog";
import { ledgerCatchUpEventId, sirahOrderReceivedMoney } from "../lib/sirah/course-revenue";
import { paymentPlanPeriods } from "../lib/sirah/payment-plan";
import { PLAN_REANCHORED_ACTION, reanchorPlan, withPlanDates } from "../lib/sirah/plan-reanchor";

installFakePrisma({ rowLocks: true });
const pk = (iso: string) => new Date(`${iso}+05:00`), utc = (day: string) => new Date(`${day}T00:00:00Z`);
const day = (value: unknown) => (value as Date).toISOString().slice(0, 10);
const DEC_20 = pk("2026-12-20T12:00:00"), JAN_1 = pk("2027-01-01T15:00:00"), JAN_20 = pk("2027-01-20T12:00:00");

let service: typeof import("../services/sirah-plan-reanchor.service");
before(async () => { service = await import("../services/sirah-plan-reanchor.service"); });
let courseId = "";
beforeEach(() => { tables.clear(); courseId = randomUUID(); table("course").push({ id: courseId, slug: SIRAH_SLUG }); });

/** Joined on `joined`, on a plan with that day as its billing day; `paid` are the months paid on the plan. */
function student(name: string, joined: string, paid: string[], overrides: Row = {}) {
  const id = name, start = new Date(`${joined}T12:00:00Z`);
  table("user").push({ id: `u-${id}`, email: `${name}@example.test`, fullName: name });
  table("sirahOrder").push({
    ...defaults.sirahOrder, id, userId: `u-${id}`, courseId, batchCode: SIRAH_BATCH, reference: `REF-${name}`, plan: "MONTHLY", method: "JAZZCASH",
    currency: "PKR", amountMinor: 300000, pricingVersion: "v", paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1, partnerCode: null,
    graceAccessUntil: null, programmeStart: start, ...startCycle(start, C), nextBillingAt: pk("2027-01-07T00:00:00"), accessEndsAt: pk("2026-12-16T00:00:00"), ...overrides,
  });
  table("sirahPaymentEvent").push({ id: `e-${id}`, orderId: id, kind: "FIRST", createdAt: start });
  table("sirahPaymentPlan").push({ id: `p-${id}`, orderId: id, billingDay: start.getUTCDate(), firstDueAt: utc(joined), monthlyMinor: 300000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
  for (const month of paid) {
    table("sirahPaymentPeriod").push({ id: `${id}-${month}`, planId: `p-${id}`, periodMonth: month, dueAt: utc(`${month}-${joined.slice(-2)}`), amountMinor: 300000, arrearsPartMinor: 0 });
    table("sirahLedgerPayment").push({ id: `l-${id}-${month}`, orderId: id, periodId: `${id}-${month}`, amountMinor: 300000, currency: "PKR", method: "JAZZCASH", receivedAt: start });
  }
}
const stored = () => JSON.stringify([...tables].filter(([, rows]) => rows.length));
const outcome = async (now: Date) => Object.fromEntries((await service.reviewPlanReanchor(now)).rows.map((row) => [row.order.id,
  `${row.before.standing}${row.before.access ? "+" : "-"} ${row.after?.standing}${row.after?.access ? "+" : "-"}${row.problem ? " STOP" : ""}`]));

test("after the grace day, a student who paid November only goes from due to pending; December paid stays paid", async () => {
  student("november", "2026-11-30", ["2026-11"]);
  student("december", "2026-11-29", ["2026-11", "2026-12"]);
  const untouched = stored();
  assert.deepEqual(await outcome(DEC_20), { november: "DUE+ PENDING-", december: "PAID+ PAID+" });
  // On 1 January the plan's own month is January, so November's payer is out already.
  assert.deepEqual(await outcome(JAN_1), { november: "PENDING- PENDING-", december: "PAID+ PAID+" });
  // The same late access would come back after January's grace day.
  assert.equal((await outcome(JAN_20)).december, "DUE+ PENDING-");
  assert.equal(stored(), untouched, "a dry run writes nothing");
});

test("apply moves the dates in their own months, keeps every payment and link, and finds nothing the second time", async () => {
  student("november", "2026-11-30", ["2026-11"]);
  student("december", "2026-11-29", ["2026-11", "2026-12"]);
  const payments = JSON.stringify(table("sirahLedgerPayment")), orders = JSON.stringify(table("sirahOrder"));
  assert.equal(await service.applyPlanReanchor(DEC_20), 2);
  assert.deepEqual(table("sirahPaymentPlan").map((plan) => [plan.billingDay, day(plan.firstDueAt), plan.monthlyMinor]), [[7, "2026-11-07", 300000], [7, "2026-11-07", 300000]]);
  assert.deepEqual(table("sirahPaymentPeriod").map((period) => [period.periodMonth, day(period.dueAt)]), [["2026-11", "2026-11-07"], ["2026-11", "2026-11-07"], ["2026-12", "2026-12-07"]]);
  assert.equal(JSON.stringify(table("sirahLedgerPayment")), payments);
  assert.equal(JSON.stringify(table("sirahOrder")), orders);
  const audits = table("sirahAudit").filter((audit) => audit.action === PLAN_REANCHORED_ACTION);
  assert.equal(audits.length, 2);
  assert.equal((audits[0].detail as { before: { billingDay: number } }).before.billingDay, 29);
  assert.equal(await service.applyPlanReanchor(DEC_20), 0);
});

test("course revenue reads the same after the move: every payment matched, none left ambiguous", async () => {
  student("paid", "2026-11-29", ["2026-11", "2026-12"]);
  const money = { provider: "JAZZCASH", amountMinor: 300000, currency: "PKR" };
  const ledger = table("sirahLedgerPayment");
  ledger[1].receivedAt = pk("2026-12-19T00:00:00");
  tables.set("sirahPaymentEvent", [
    ...ledger.map((row, index) => ({ id: ledgerCatchUpEventId(row.id as string), orderId: "paid", kind: index ? "RENEWAL" : "FIRST", createdAt: row.receivedAt, ...money })),
    { id: "manual:in-app", orderId: "paid", kind: "RENEWAL", createdAt: DEC_20, ...money }, // the day after the ledger month
  ]);
  const revenue = () => {
    const read = sirahOrderReceivedMoney(table("sirahPaymentEvent") as never, table("sirahLedgerPayment") as never);
    return { received: read.received.reduce((sum, item) => sum + item.amountMinor, 0), ambiguous: read.ambiguous.length };
  };
  assert.deepEqual(revenue(), { received: 900000, ambiguous: 0 });
  assert.equal(await service.applyPlanReanchor(DEC_20), 1);
  assert.deepEqual(revenue(), { received: 900000, ambiguous: 0 });
});

test("one unexpected result stops the whole run", async () => {
  student("november", "2026-11-30", ["2026-11"]);
  student("cash", "2026-11-27", ["2026-11"], { method: "CASH", accessEndsAt: null }); // no paid-through limit of its own
  student("left", "2026-11-27", ["2026-11"], { enrolmentState: "CANCELLED", cancelledAt: DEC_20, leftType: "LEFT_BY_CHOICE" });
  student("later", "2026-11-27", ["2026-11"], { graceAccessUntil: JAN_20 });
  const untouched = stored(), result = await outcome(DEC_20);
  assert.deepEqual([result.november, result.cash, result.left, result.later], ["DUE+ PENDING-", "DUE+ DUE+ STOP", "LEFT- LEFT- STOP", "PAY_LATER+ PAY_LATER+ STOP"]);
  await assert.rejects(service.applyPlanReanchor(DEC_20), /Nothing was written.*REF-cash/);
  assert.equal(stored(), untouched);
});

test("plans on the cohort day and other cohorts are not listed", async () => {
  student("cohort", "2026-11-07", ["2026-11"]);
  student("other", "2026-11-30", ["2026-11"], { batchCode: "another" });
  assert.deepEqual(await outcome(DEC_20), {});
});

test("a scheduled change of amount still starts in the same month", () => {
  const terms = { billingDay: 30, firstDueAt: utc("2026-11-30"), monthlyMinor: 300, arrearsPartMinor: 50, openingArrearsMinor: 120, nextMonthlyMinor: 500, nextArrearsMinor: 0, periods: [] };
  for (const [changeAt, moved] of [["2027-01-30", "2027-01-07"], ["2027-01-15", "2027-01-07"], ["2027-01-31", "2027-02-07"]]) {
    const plan = { ...terms, changeAt: utc(changeAt) }, result = reanchorPlan(plan, C, JAN_1);
    assert.ok(result.ok, changeAt);
    assert.equal(day(result.after.changeAt), moved);
    const amounts = (value: typeof plan) => paymentPlanPeriods(value, [], pk("2027-06-10T00:00:00"), C).map((period) => period.amountMinor);
    assert.deepEqual(amounts(withPlanDates(plan, result.after)), amounts(plan));
  }
  const wrong = reanchorPlan({ ...terms, changeAt: null, periods: [{ id: "x", periodMonth: "2026-12", dueAt: utc("2027-01-01"), amountMinor: 1, arrearsPartMinor: 0, payments: [] }] }, C, JAN_1);
  assert.ok(!wrong.ok && /another month/.test(wrong.reason));
});
