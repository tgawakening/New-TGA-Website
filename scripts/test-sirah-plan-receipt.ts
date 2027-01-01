/* A student on a staff payment plan uploads a receipt: it waits for staff like
 * every other, and approval records it once, against its plan month.
 * In-memory database, no network.
 *   npm run test:sirah-plan-receipt */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { before, beforeEach, mock } from "node:test";
import { installFakePrisma, table, tables, defaults, type Row } from "./fixtures/fake-prisma";
import { sirahReceiptEvidenceSchema } from "../lib/sirah/registration-payment";

const base = "https://tga.example", TOKEN = "isolated-super-admin-token";
for (const key of Object.keys(process.env)) if (key.startsWith("SIRAH_") || key.startsWith("ADMIN_")) delete process.env[key];
Object.assign(process.env, {
  NEXT_PUBLIC_APP_URL: base, ADMIN_DASHBOARD_EMAIL: "owner@tga.example", ADMIN_DASHBOARD_PASSWORD: "owner-test-password",
  ADMIN_DASHBOARD_SECRET: "isolated-admin-test-secret", ADMIN_API_TOKEN: TOKEN,
});
installFakePrisma({ rowLocks: true });
mock.module("server-only", { namedExports: {} });
mock.module("next/headers", { namedExports: { cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() } });
// Mid-January 2027: January's month (due the 7th) is owed, February's is not open yet.
mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-10T07:00:00Z") });

let admin: typeof import("../services/sirah-admin.service");
let receipts: typeof import("../services/sirah-receipts.service");
let registration: typeof import("../services/sirah-registration.service");
let cycles: typeof import("../lib/sirah/student-cycles");
let access: typeof import("../services/sirah-plan-access.service");
let link: typeof import("../services/sirah-payment-link.service");
let ledgerPost: (request: Request) => Promise<Response>;
let SLUG = "", courseId = "";
before(async () => {
  admin = await import("../services/sirah-admin.service");
  receipts = await import("../services/sirah-receipts.service");
  registration = await import("../services/sirah-registration.service");
  cycles = await import("../lib/sirah/student-cycles");
  access = await import("../services/sirah-plan-access.service");
  link = await import("../services/sirah-payment-link.service");
  ({ POST: ledgerPost } = await import("../app/api/admin/sirah/ledger/route"));
  ({ SIRAH_SLUG: SLUG } = await import("../lib/sirah/catalog"));
});
beforeEach(() => {
  tables.clear();
  mock.timers.setTime(Date.parse("2027-01-10T07:00:00Z"));
  courseId = randomUUID();
  table("course").push({ id: courseId, slug: SLUG });
});

type Order = Row & { id: string; userId: string; revision: number; paymentState: string; enrolmentState: string; paidCount: number };
/** December paid in the plan, January (PKR 2,000) owed. No locked terms, as
 * staff-added plan students have none. */
function student(over: Row = {}) {
  const userId = randomUUID(), id = randomUUID(), planId = randomUUID(), periodId = randomUUID();
  const at = new Date("2026-12-05T08:00:00Z");
  table("user").push({ id: userId, email: `${userId}@example.test`, fullName: "Plan Student", role: "STUDENT", status: "ACTIVE", createdAt: at });
  const order: Row = {
    ...defaults.sirahOrder, id, userId, courseId, batchCode: "b", reference: `SIRAH-${id}`, phoneE164: "+923001234567", countryCode: "PK", countryName: "Pakistan",
    marketCode: "PK", plan: "MONTHLY", method: "JAZZCASH", currency: "PKR", amountMinor: 350000, totalMinor: 4200000, pricingVersion: "v",
    paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1, paidMinor: 200000, createdAt: at, updatedAt: at, ...over,
  };
  table("sirahOrder").push(order);
  table("sirahPaymentPlan").push({ id: planId, orderId: id, firstDueAt: new Date("2026-12-07"), billingDay: 7, monthlyMinor: 200000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
  table("sirahPaymentPeriod").push({ id: periodId, planId, periodMonth: "2026-12", dueAt: new Date("2026-12-07"), amountMinor: 200000, arrearsPartMinor: 0 });
  const paymentId = randomUUID();
  table("sirahLedgerPayment").push({ id: paymentId, orderId: id, periodId, amountMinor: 200000, currency: "PKR", method: "JAZZCASH", receivedAt: at, createdAt: at, note: null, createdBy: "admin:test" });
  return { order: order as Order, periodId, paymentId };
}
const file = () => ({ data: new Uint8Array(0), filename: "receipt.pdf", mime: "application/pdf", sha256: randomUUID(), storageKey: `uploads/${randomUUID()}/receipt.pdf` });
const upload = (order: Order, details: Row = {}) =>
  receipts.submitSirahEvidence(order.id, order.userId, sirahReceiptEvidenceSchema.parse({ revision: order.revision, ...details }), file());
const act = (order: Order, action: "APPROVE" | "REJECT", extra: Row = {}) =>
  admin.actOnSirahOrder({ action, orderId: order.id, revision: order.revision, ...(action === "APPROVE" ? { verifiedTransfer: true } : { note: "Unreadable" }), ...extra } as Parameters<typeof admin.actOnSirahOrder>[0], "admin:test");
const ledger = (order: Order) => table("sirahLedgerPayment").filter((row) => row.orderId === order.id);
const card = async (order: Order) => (await cycles.studentCurrentCycles(order.userId, new Date()))[0];
const row = async (order: Order) => (await admin.listSirahAdmin(new URLSearchParams({ q: String(order.reference) }))).rows[0];
const later = (minutes = 1) => mock.timers.setTime(Date.now() + minutes * 60_000);
const byHand = (order: Order) => ledgerPost(new Request(`${base}/x`, {
  method: "POST", headers: { origin: base, "x-admin-token": TOKEN, "content-type": "application/json" },
  body: JSON.stringify({ action: "payment", id: order.id, amount: "2000", method: "JAZZCASH", date: "2027-01-10", periodMonth: "2027-01" }),
}));

test("the whole path: upload, waiting for staff, approved once against its plan month", async () => {
  const { order } = student();
  const due = await card(order);
  assert.ok(due.state === "DUE" && due.route === "MANUAL" && due.month === "January 2027" && due.amountMinor === 200000);
  const live = await registration.publicSirahOrder(order.id, order.userId);
  assert.ok(live.planReceipts && live.manualEvidenceAllowed, "no locked terms needed");

  await upload(order);
  assert.equal(order.paymentState, "AWAITING_REVIEW");
  assert.equal(ledger(order).length, 1, "no money recorded yet");
  assert.equal(table("sirahReceipt").length, 1);
  const pending = await card(order);
  assert.ok(pending.state === "PENDING_VERIFICATION" && pending.month === "January 2027" && pending.amountMinor === 200000);
  assert.ok(await access.canAccessSirahWithPlan(order as never, new Date()), "waiting for review does not close their classes");
  const listed = await row(order);
  assert.deepEqual([listed.planReceipt?.label, listed.planReceipt?.dueMinor], ["January 2027", 200000]);
  assert.equal((await admin.listSirahAdmin(new URLSearchParams("payment=RECEIPTS_TO_APPROVE"))).rows.length, 1, "in the same approval queue");
  await assert.rejects(upload(order), /already being reviewed/);

  later();
  const revision = order.revision;
  await act(order, "APPROVE", { transactionReference: "TX-1001" });
  assert.deepEqual([order.paymentState, order.enrolmentState, order.paidCount], ["PAID", "ACTIVE", 1]);
  const [, january] = ledger(order);
  assert.deepEqual([january.amountMinor, january.method, january.createdBy], [200000, "JAZZCASH", "admin:test"]);
  assert.equal(table("sirahPaymentPeriod").find((period) => period.id === january.periodId)?.periodMonth, "2027-01");
  assert.equal(table("sirahPaymentEvent").length, 0, "one ledger payment, no second count");
  assert.equal((await card(order)).state, "PAID");
  await assert.rejects(act(order, "APPROVE", { revision }), /changed/);
  assert.equal(ledger(order).length, 2);
});

test("emails to a plan student carry the plan month, never the order's own fee", async () => {
  const { order } = student();
  await upload(order); later(); await act(order, "APPROVE");
  const mails = table("sirahNotification").filter((entry) => String(entry.toEmail).includes(order.userId)).map((entry) => JSON.stringify(entry));
  assert.ok(mails.length >= 1);
  assert.ok(mails.some((mail) => mail.includes("for January 2027")));
  for (const mail of mails) assert.ok(!mail.includes("3,500"), mail);
});

test("a rejected receipt is asked for again; recording the month by hand ends that", async () => {
  const { order } = student();
  await upload(order);
  assert.equal((await byHand(order)).status, 409, "not by hand while a receipt waits");
  await act(order, "REJECT");
  assert.equal(order.paymentState, "REJECTED");
  const due = await card(order);
  assert.ok(due.state === "DUE" && due.route === "MANUAL" && due.rejected);
  assert.equal(ledger(order).length, 1);
  later();
  await upload(order);
  assert.equal(order.paymentState, "AWAITING_REVIEW");
  await act(order, "REJECT");
  assert.equal((await byHand(order)).status, 200);
  assert.equal(order.paymentState, "PAID");
  assert.equal((await card(order)).state, "PAID");
});

test("approval never double-counts: already recorded, too much, or a used reference", async () => {
  const { order, periodId } = student();
  await upload(order);
  later();
  await assert.rejects(act(order, "APPROVE", { verifiedAmount: "2500" }), /left to pay/);
  await assert.rejects(act(order, "APPROVE", { currency: "USD" }), /Nothing was recorded/);
  table("sirahLedgerPayment").push({ id: "by-hand", orderId: order.id, periodId, amountMinor: 1, currency: "PKR", method: "BANK", receivedAt: new Date(), createdAt: new Date(), createdBy: "x" });
  await assert.rejects(act(order, "APPROVE"), /already recorded/);
  table("sirahLedgerPayment").pop();
  await act(order, "APPROVE", { verifiedAmount: "500", transactionReference: "TX-7" });
  const part = await card(order);
  assert.ok(part.state === "DUE" && part.amountMinor === 150000, "a part payment leaves the rest due");
  later(); await upload(order); later();
  await assert.rejects(act(order, "APPROVE", { transactionReference: "TX-7" }), /already been used/);
  const other = student().order;
  await upload(other); later();
  await assert.rejects(act(other, "APPROVE", { transactionReference: "TX-7" }), /already been used/);
  assert.equal(ledger(other).length, 1);
});

test("the next month can be paid shortly before it is due, and a stale card is refused", async () => {
  const { order } = student();
  await assert.rejects(upload(order, { cycleDueAt: "2027-02-07T00:00:00.000Z" }), /Reload/, "January is owed first");
  await upload(order); later(); await act(order, "APPROVE");
  await assert.rejects(upload(order), /Reload/, "nothing is payable mid-month");
  mock.timers.setTime(Date.parse("2027-01-30T07:00:00Z"));
  const early = await card(order);
  assert.ok(early.state === "PAID" && early.earlyPay?.upcomingMonth === "February 2027");
  await upload(order, { cycleDueAt: early.earlyPay.upcomingDueAt });
  later(); await act(order, "APPROVE");
  const last = ledger(order).at(-1)!;
  assert.equal(table("sirahPaymentPeriod").find((period) => period.id === last.periodId)?.periodMonth, "2027-02");
});

test("a student let in from the plan itself keeps access through review and rejection, and their link opens the upload", async () => {
  const { order, periodId, paymentId } = student({ paidCount: 0, paidMinor: 0 });
  table("sirahAudit").push({ id: "a", orderId: order.id, actor: "x", action: "MONTHLY_PLAN_ACCESS_APPROVED", createdAt: new Date("2026-12-06"), detail: { paymentId, periodId, amountMinor: 200000, currency: "PKR", method: "JAZZCASH", fundsConfirmed: true } });
  assert.equal(await link.paymentLinkDestination(order.id, order.userId), "/dashboard#payments");
  assert.equal((await card(order)).state, "DUE");
  const open = () => access.canAccessSirahWithPlan(order as never, new Date());
  assert.ok(await open());
  await upload(order); assert.ok(await open(), "under review");
  await act(order, "REJECT"); assert.ok(await open(), "rejected, still in grace");
  later(); await upload(order); later(); await act(order, "APPROVE"); assert.ok(await open());
  mock.timers.setTime(Date.parse("2027-01-25T07:00:00Z")); assert.ok(await open(), "paid past the grace day");
});

test("not for card or cancelled orders, or a first payment not yet approved", async () => {
  const cardOrder = student({ method: "STRIPE" }).order;
  await assert.rejects(upload(cardOrder), /does not match/);
  const gone = student({ cancelledAt: new Date(), enrolmentState: "CANCELLED" }).order;
  await assert.rejects(upload(gone));
  const first = student({ paidCount: 0, paymentState: "UNPAID", enrolmentState: "PENDING" }).order;
  await assert.rejects(upload(first), /locked payment terms/);
  assert.equal(await link.paymentLinkDestination(first.id, first.userId), `/seerah/register?order=${first.id}`);
  assert.equal(table("sirahReceipt").length, 0);
});
