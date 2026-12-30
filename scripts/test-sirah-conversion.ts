/** Moving a student between paying and a full scholarship, and what the card
 * provider reports afterwards. In-memory database, no provider calls. */
import assert from "node:assert/strict";
import { before, beforeEach, mock, test } from "node:test";
import type Stripe from "stripe";
import { defaults, installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";
import { CONVERTED_PAYING_PRICING_VERSION } from "../lib/sirah/standard-monthly";
import { conversionChoices } from "../lib/sirah/conversion";

installFakePrisma({ rowLocks: true });
for (const key of Object.keys(process.env)) if (key.startsWith("SIRAH_") || key === "RESEND_API_KEY") delete process.env[key];

let role: { fullStudentAccess: boolean } | null = null;
const file = (path: string) => new URL(path, import.meta.url).href;
mock.module(file("../lib/auth/sirah-workspace.ts"), { namedExports: { getSirahWorkspaceAccess: async () => role && { ...role, actor: { role: "ADMIN", id: "a", email: "admin@example.test", label: "admin" } } } });

const pk = (iso: string) => new Date(`${iso}T00:00:00+05:00`);
const NOW = pk("2026-12-31"), DEC_7 = pk("2026-12-07"), JAN_7 = pk("2027-01-07");
const FREE = { pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, totalMinor: 0, plan: "ANNUAL", method: null, paymentState: "UNPAID", paidCount: 0, paidMinor: 0, nextBillingAt: null, accessEndsAt: null };

let service: typeof import("../services/sirah-conversion.service");
let webhooks: typeof import("../services/sirah-webhooks.service");
let access: typeof import("../services/sirah-confirmation.service").canAccessSirah;
let check: typeof import("../services/sirah-integrity.service").checkSirahOverview;
before(async () => {
  service = await import("../services/sirah-conversion.service");
  webhooks = await import("../services/sirah-webhooks.service");
  ({ canAccessSirah: access } = await import("../services/sirah-confirmation.service"));
  ({ checkSirahOverview: check } = await import("../services/sirah-integrity.service"));
});

/** A monthly student with one event for each paid month. */
function student(overrides: Row = {}) {
  const row: Row = {
    ...defaults.sirahOrder, id: "order", userId: "user", courseId: "course", reference: "REF-1", countryCode: "PK", countryName: "Pakistan",
    plan: "MONTHLY", method: "JAZZCASH", currency: "PKR", amountMinor: 300000, totalMinor: 3600000, ledgerFeeMinor: null, ledgerFeeCurrency: null, pricingVersion: "v",
    paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 2, paidMinor: 600000, nextBillingAt: JAN_7, accessEndsAt: pk("2027-01-16"), programmeStart: pk("2026-11-10"), programmeEnd: pk("2027-11-07"),
    cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: DEC_7, partnerCode: null, isTest: false, terms: { version: "t" }, paymentPlan: null,
    graceAccessUntil: null, graceAccessReason: null, graceAccessGrantedBy: null, graceAccessGrantedAt: null, revision: 4, createdAt: pk("2026-11-10"), updatedAt: NOW, ...overrides,
  };
  table("sirahOrder").push(row);
  for (let month = 0; month < Number(row.paidCount); month++)
    table("sirahPaymentEvent").push({ id: `event-${month}`, orderId: row.id, kind: month ? "RENEWAL" : "FIRST", amountMinor: 300000, currency: "PKR", provider: "JAZZCASH", createdAt: new Date(pk("2026-11-10").getTime() + month * 30 * 86400000) });
  return row;
}
const none = async () => { throw Error("No card subscription to cancel"); };
const free = (row: Row, cancel: (order: Row) => Promise<void> = none) =>
  service.convertSirahStudent({ to: "SCHOLARSHIP", orderId: "order", revision: row.revision as number, reason: "Hardship" }, "admin", NOW, cancel as never);
const paying = (row: Row, over: Row = {}, now = NOW) =>
  service.convertSirahStudent({ to: "PAYING", orderId: "order", revision: row.revision as number, reason: "Can pay now", plan: "MONTHLY", method: "JAZZCASH", fee: "2000", ...over } as never, "admin", now, none);
const audits = () => table("sirahAudit").map((audit) => audit.action);
const allAgree = async (now = NOW) => { const { ok, report } = await check(now); assert.ok(ok, report); return report; };

beforeEach(() => {
  tables.clear(); role = null;
  table("course").push({ id: "course", slug: SIRAH_SLUG });
  table("user").push({ id: "user", fullName: "Private Name", email: "private@example.test", status: "ACTIVE" });
});

test("a paying student becomes a full scholarship: nothing of the old plan is left, and what they paid stays", async () => {
  const row = student({ enrolmentState: "PENDING", paymentState: "UNPAID", nextBillingAt: DEC_7, accessEndsAt: DEC_7, discount: { kind: "x" }, graceAccessUntil: JAN_7 });
  table("sirahAudit").push({ id: "cut", orderId: "order", action: "AGREED_FEE_REDUCED", detail: {} });
  await free(row);
  assert.equal(row.pricingVersion, SCHOLARSHIP_ORDER_VERSION);
  assert.deepEqual([row.amountMinor, row.totalMinor, row.ledgerFeeMinor, row.ledgerFeeCurrency], [0, 0, 0, "PKR"]);
  for (const field of ["method", "nextBillingAt", "accessEndsAt", "cycleBillingDay", "cycleGraceDay", "cycleFirstDueAt", "discount", "graceAccessUntil"]) assert.equal(row[field], null, field);
  assert.deepEqual([row.paidCount, row.paidMinor, row.plan, row.revision, row.enrolmentState], [2, 600000, "MONTHLY", 5, "ACTIVE"]);
  assert.equal(table("sirahPaymentEvent").length, 2);
  assert.ok(access(row as never, NOW));
  // The old reduced fee can no longer be "restored" onto a free place.
  assert.ok(audits().includes("AGREED_FEE_CLEARED"));
  const before = (table("sirahAudit").at(-1)!.detail as { before: Row }).before;
  assert.equal(before.amountMinor, 300000);
  assert.equal(before.method, "JAZZCASH");
  const report = await allAgree();
  assert.doesNotMatch(report, /tidied/);
});

test("the old ledger plan goes, the money recorded in it stays", async () => {
  const row = student({ paidCount: 0, paidMinor: 0 });
  row.paymentPlan = { id: "plan", periods: [{ id: "period" }] };
  table("sirahPaymentPlan").push({ id: "plan", orderId: "order" });
  table("sirahPaymentPeriod").push({ id: "period", planId: "plan" });
  table("sirahLedgerPayment").push({ id: "money", orderId: "order", periodId: "period", amountMinor: 300000 });
  await free(row);
  assert.deepEqual([table("sirahPaymentPlan").length, table("sirahPaymentPeriod").length], [0, 0]);
  assert.deepEqual(table("sirahLedgerPayment").map((entry) => [entry.id, entry.periodId]), [["money", null]]);
  const before = (table("sirahAudit").at(-1)!.detail as { before: { paymentPlan: { id: string }; ledgerLinks: { periodId: string }[] } }).before;
  assert.equal(before.paymentPlan.id, "plan");
  assert.deepEqual(before.ledgerLinks.map((link) => link.periodId), ["period"]);
  assert.equal(row.plan, "ANNUAL", "nothing paid in the app: stored as an approved scholarship is");
});

const card = { method: "STRIPE", providerSubscriptionId: "sub_1", providerPlanId: "price", checkoutToken: "token", providerOrderId: "cs_1" };
const ended = (type = "customer.subscription.deleted") => ({ id: "evt", type, data: { object: { id: "sub_1", metadata: { sirahOrderId: "order", checkoutToken: "token" } } } }) as unknown as Stripe.Event;
const failedCharge = { id: "evt2", type: "invoice.payment_failed", data: { object: { id: "in_1", parent: { subscription_details: { subscription: "sub_1" } } } } } as unknown as Stripe.Event;
const stripe = {
  subscriptions: { retrieve: async () => ({ id: "sub_1", status: "canceled", metadata: { sirahOrderId: "order", checkoutToken: "token" } }) },
  invoices: { retrieve: async () => ({ id: "in_1", status: "open" }) },
} as unknown as Stripe;

test("card payments are stopped first, and Stripe reporting it, during or after, leaves the free place open", async () => {
  const row = student(card);
  let cancelled = 0;
  const result = await free(row, async (order) => {
    cancelled++;
    assert.deepEqual([order.providerSubscriptionId, order.method, row.amountMinor], ["sub_1", "STRIPE", 300000]);
    assert.equal(await webhooks.handleSirahStripeEvent(ended(), stripe), true); // before the record has changed
    assert.equal(row.cancelledAt, null);
  });
  assert.deepEqual([cancelled, result.cardStopped, row.providerSubscriptionId, row.checkoutToken], [1, true, null, null]);
  for (const event of [ended(), ended("customer.subscription.updated"), failedCharge]) assert.equal(await webhooks.handleSirahStripeEvent(event, stripe), true);
  assert.deepEqual([row.cancelledAt, row.enrolmentState, row.paymentState], [null, "ACTIVE", "PAID"]);
  assert.equal(table("sirahNotification").length, 0, "no cancellation email");
  // Money Stripe took that is not on record must not pass quietly.
  await assert.rejects(webhooks.handleSirahStripeEvent({ ...failedCharge, type: "invoice.paid" } as Stripe.Event, stripe), /ownership/);
  assert.ok(access(row as never, NOW));
});

test("the provider refusing leaves the student as they were, and a later real cancellation still counts", async () => {
  const row = student(card), was = { ...row };
  await assert.rejects(free(row, async () => { throw Error("Stripe is down"); }), /Stripe is down/);
  assert.deepEqual(row, was);
  assert.deepEqual(audits(), ["FEE_CONVERSION_STARTED", "FEE_CONVERSION_ABANDONED"]);
  await webhooks.handleSirahStripeEvent(ended(), stripe);
  assert.ok(row.cancelledAt, "a student whose subscription really ended is still closed");
});

test("a record that changes while the card is being stopped is not overwritten, and can be converted again", async () => {
  const row = student(card);
  await assert.rejects(free(row, async () => { row.revision = 9; }), /Card payments are stopped/);
  assert.equal(row.amountMinor, 300000);
  await free(row, async () => {});
  assert.equal(row.amountMinor, 0);
});

test("a subscription is stopped even if its method was edited away, and an unknown one is refused", async () => {
  let provider = "";
  await free(student({ ...card, method: null }), async (order) => { provider = String(order.method); });
  assert.equal(provider, "STRIPE");
  tables.set("sirahOrder", []);
  const odd = student({ ...card, method: null, providerSubscriptionId: "odd" });
  await assert.rejects(free(odd), /unknown provider/);
});

test("a closed registration reopens as a free place; an existing one is tidied, then refused", async () => {
  const row = student({ enrolmentState: "CANCELLED", cancelledAt: DEC_7, leftType: "CARD_FAILED", leftReason: "Card failed" });
  await free(row);
  assert.deepEqual([row.enrolmentState, row.cancelledAt, row.leftType, row.leftReason], ["ACTIVE", null, null, null]);
  await assert.rejects(free(row), /already on a full scholarship/);
  row.method = "JAZZCASH";
  await free(row);
  assert.equal(row.method, null);
});

test("refused while money is in motion, after the programme, or on a stale screen", async () => {
  const cases: [Row, RegExp][] = [
    [{ paymentState: "AWAITING_REVIEW" }, /receipt/], [{ paymentState: "PROCESSING" }, /processing/], [{ paymentState: "REFUND_PENDING" }, /refund/i],
    [{ archivedAt: NOW }, /Restore/], [{ excludedAt: NOW }, /Restore/], [{ enrolmentState: "COMPLETED" }, /ended/], [{ programmeEnd: DEC_7 }, /ended/],
    [{ paidCount: 0, method: "STRIPE", providerOrderId: "cs_1", paymentState: "FAILED" }, /unfinished/],
  ];
  for (const [over, message] of cases) { tables.set("sirahOrder", []); tables.set("sirahPaymentEvent", []); await assert.rejects(free(student(over)), message); }
  tables.set("sirahOrder", []);
  const row = student();
  await assert.rejects(free({ revision: 3 }), /Reload first/);
  await assert.rejects(paying(row), /Only a full scholarship/);
  table("sirahSettlement").push({ id: "link", orderId: "order", status: "PENDING" });
  await assert.rejects(free(row), /payment link is open/);
  assert.equal(table("sirahAudit").length, 0);
});

test("a free place that never paid moves to paying as a new registration would: owes, and no access until paid", async () => {
  const row = student(FREE);
  table("sirahScholarshipApplication").push({ id: "application", orderId: "order" });
  await paying(row);
  assert.deepEqual([row.pricingVersion, row.plan, row.method, row.amountMinor, row.totalMinor, row.ledgerFeeMinor], [CONVERTED_PAYING_PRICING_VERSION, "MONTHLY", "JAZZCASH", 200000, 2400000, null]);
  assert.deepEqual([row.enrolmentState, row.paymentState, row.nextBillingAt], ["PENDING", "UNPAID", null]);
  assert.equal(access(row as never, NOW), false);
  await allAgree();
  // An ordinary fee now, though the approved application stays linked.
  const { readStaffManagedSignals } = await import("../services/sirah-bespoke-signals.service");
  const { prisma } = await import("../lib/prisma");
  assert.equal((await readStaffManagedSignals(prisma, row as never)).scholarship, false);
  assert.equal((await readStaffManagedSignals(prisma, { ...row, pricingVersion: SCHOLARSHIP_ORDER_VERSION } as never)).scholarship, true);
  // Their first approved payment opens the course.
  const { confirmSirahPaymentInTransaction } = await import("../services/sirah-confirmation.service");
  await confirmSirahPaymentInTransaction(prisma as never, { orderId: "order", eventId: "manual:1", provider: "JAZZCASH", amountMinor: 200000, currency: "PKR", actor: "admin", receivedAt: NOW, cycleAnchorAt: NOW, suppressNotices: true } as never);
  assert.deepEqual([row.paidCount, (row.nextBillingAt as Date).getTime()], [1, JAN_7.getTime()]);
  assert.ok(access(row as never, NOW));
});

test("back to paying after earlier payments: this month is owed, the count carries on, and one payment settles it", async () => {
  for (const [now, open] of [[NOW, false], [pk("2026-12-10"), true]] as const) {
    tables.set("sirahOrder", []); tables.set("sirahPaymentEvent", []);
    const row = student({ paidCount: 1, paidMinor: 300000 });
    await free(row); await paying(row, {}, now);
    assert.deepEqual([(row.nextBillingAt as Date).getTime(), row.paidCount, row.paymentState], [DEC_7.getTime(), 1, "UNPAID"]);
    assert.equal(access(row as never, now), open, "open only until this month's grace day");
    await allAgree(now);
    const { confirmSirahPaymentInTransaction } = await import("../services/sirah-confirmation.service");
    const { prisma } = await import("../lib/prisma");
    await confirmSirahPaymentInTransaction(prisma as never, { orderId: "order", eventId: `manual:${open}`, provider: "JAZZCASH", amountMinor: 200000, currency: "PKR", actor: "admin", suppressNotices: true } as never);
    assert.deepEqual([row.paidCount, (row.nextBillingAt as Date).getTime()], [2, JAN_7.getTime()]);
    assert.ok(access(row as never, NOW));
  }
});

test("moving to paying refuses a bad fee, a cancelled place, or a plan their payments contradict", async () => {
  const row = student(FREE);
  for (const fee of ["0", "-5", "abc"]) await assert.rejects(paying(row, { fee }), /fee/);
  row.enrolmentState = "CANCELLED"; await assert.rejects(paying(row), /cancelled/); row.enrolmentState = "ACTIVE";
  Object.assign(row, { plan: "MONTHLY", paidCount: 1 }); await assert.rejects(paying(row, { plan: "ANNUAL" }), /must be monthly/);
  Object.assign(row, { paidCount: 12 }); await assert.rejects(paying(row), /already recorded/);
  Object.assign(row, { plan: "ANNUAL", paidCount: 1 }); await assert.rejects(paying(row), /whole course/);
});

test("finance keeps a month that was paid before the student became a scholarship", async () => {
  const { financeMonthCollected } = await import("../services/finance.service");
  const { DEFAULT_FX_RATES } = await import("../lib/sirah/finance");
  const row = student();
  const november = () => financeMonthCollected({ key: "2026-11", cycle: { billingDay: 7, graceDay: 15 } }, DEFAULT_FX_RATES);
  const was = await november();
  assert.equal(was.students, 1);
  await free(row);
  assert.deepEqual(await november(), was);
});

test("only Admins may convert, and the screen offers only what the record allows", async () => {
  const { POST } = await import("../app/api/admin/sirah/convert/route");
  const call = (body: unknown) => POST(new Request("https://admin.example.test/api", { method: "POST", headers: { origin: "https://admin.example.test", "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  process.env.NEXT_PUBLIC_APP_URL = "https://admin.example.test";
  const row = student(), body = { to: "SCHOLARSHIP", orderId: "order", revision: 4, reason: "Hardship" };
  for (const caller of [null, { fullStudentAccess: false }]) { role = caller; assert.equal((await call(body)).status, 401); }
  role = { fullStudentAccess: true };
  assert.equal((await call({ ...body, reason: "" })).status, 400);
  assert.equal(row.amountMinor, 300000);
  assert.equal((await call(body)).status, 200);
  assert.equal(row.amountMinor, 0);
  assert.ok(table("moderationAuditLog").some((entry) => entry.action === "CONVERTED_TO_SCHOLARSHIP"));

  const shown = { pricingVersion: "v", amountMinor: 1, method: null, nextBillingAt: null, hasDiscount: false, hasSubscription: false, hasMonthlyPlan: false, enrolmentState: "ACTIVE", cancelledAt: null };
  assert.deepEqual(conversionChoices(shown), { scholarship: "CONVERT", paying: false });
  assert.deepEqual(conversionChoices({ ...shown, cancelledAt: NOW }), { scholarship: "REOPEN", paying: false });
  const place = { ...shown, pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 };
  assert.deepEqual(conversionChoices(place), { scholarship: null, paying: true });
  assert.deepEqual(conversionChoices({ ...place, method: "STRIPE" }), { scholarship: "TIDY", paying: true });
  assert.deepEqual(conversionChoices({ ...shown, archivedAt: NOW }), { scholarship: null, paying: false });
});
