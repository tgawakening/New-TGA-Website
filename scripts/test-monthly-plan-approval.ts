/* eslint-disable @typescript-eslint/no-explicit-any -- The isolated Prisma stand-in accepts dynamic query shapes. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
const now = new Date();
const local = new Date(now.getTime() + 5 * 60 * 60 * 1000);
const month = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}`;
const due = new Date(`${month}-01T00:00:00Z`);
let paid = true;
let hasPlan = true;
let referenceUsed = false;
let firstDue = due;
let order: Record<string, any>;
let audits: Record<string, any>[];
const entry = { id: "ledger-1", orderId: "order-1", periodId: "period-1", amountMinor: 100000, currency: "PKR", method: "JAZZCASH", receivedAt: due };
const plan = () => ({ id: "plan-1", orderId: "order-1", firstDueAt: firstDue, billingDay: 15, monthlyMinor: 100000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null,
  periods: [{ id: "period-1", periodMonth: firstDue.toISOString().slice(0, 7), dueAt: firstDue, amountMinor: 100000, arrearsPartMinor: 0, payments: paid ? [entry] : [] }] });
const db: any = {
  $queryRaw: async () => [],
  $transaction: async (fn: (tx: any) => Promise<unknown>) => fn(db),
  sirahOrder: {
    findUnique: async () => ({ ...order, events: [] }),
    findUniqueOrThrow: async () => ({ ...order }),
    update: async ({ data }: any) => { Object.assign(order, { ...data, revision: order.revision + 1 }); return order; },
  },
  sirahPaymentPlan: { findUnique: async () => hasPlan ? plan() : null },
  sirahLedgerPayment: { findMany: async () => paid ? [entry] : [], findUnique: async () => paid ? entry : null },
  sirahSettlement: { findFirst: async () => null },
  sirahPaymentEvent: { findUnique: async () => referenceUsed ? { orderId: "other", amountMinor: 100000, currency: "PKR", order: { reference: "OTHER" } } : null },
  sirahAudit: {
    findFirst: async ({ where }: any) => audits.find((a) => a.orderId === where.orderId && a.action === where.action) ?? null,
    findMany: async () => [],
    findUnique: async ({ where }: any) => audits.find((a) => a.id === where.id) ?? null,
    create: async ({ data }: any) => { audits.push(data); return data; },
  },
};
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: db } });
mock.module(file("../services/sirah-settlement.service.ts"), { namedExports: { lockLedgerOrder: async () => {}, assertLedgerUnlocked: async () => {} } });
let act: typeof import("../services/sirah-admin.service").actOnSirahOrder;
let canAccess: typeof import("../services/sirah-plan-access.service").canAccessSirahWithPlan;
before(async () => { ({ actOnSirahOrder: act } = await import("../services/sirah-admin.service")); ({ canAccessSirahWithPlan: canAccess } = await import("../services/sirah-plan-access.service")); });
beforeEach(() => {
  paid = true; hasPlan = true; referenceUsed = false; audits = []; firstDue = due;
  order = { id: "order-1", method: "JAZZCASH", currency: "PKR", countryCode: "PK", amountMinor: 350000, plan: "ANNUAL", paymentState: "AWAITING_REVIEW", enrolmentState: "PENDING", revision: 1, paidCount: 0, paidMinor: 0, archivedAt: null, cancelledAt: null, programmeEnd: null, programmeStart: null, accessEndsAt: null };
});
const approve = (extra: Record<string, unknown> = {}) => act({ action: "APPROVE", orderId: "order-1", revision: 1, verifiedTransfer: true, verifiedAmount: "1000", currency: "PKR", transactionReference: "verified-reference", ...extra } as any, "admin");

test("paid monthly ledger period activates access without adding a payment event or changing ledger totals", async () => {
  await approve();
  assert.equal(order.enrolmentState, "ACTIVE"); assert.equal(order.paymentState, "PAID");
  assert.equal(order.paidCount, 0); assert.equal(order.paidMinor, 0);
  assert.equal(audits.length, 1); assert.equal(audits[0].action, "MONTHLY_PLAN_ACCESS_APPROVED");
  assert.equal(await canAccess(order as any, now), true);
  paid = false;
  assert.equal(await canAccess(order as any, now), false);
});

test("unpaid period, duplicate reference and missing funds confirmation cannot activate", async () => {
  paid = false; await assert.rejects(() => approve(), /fully paid/); assert.equal(audits.length, 0);
  paid = true; referenceUsed = true; await assert.rejects(() => approve(), /already been used/); assert.equal(audits.length, 0);
  referenceUsed = false; await assert.rejects(() => approve({ verifiedTransfer: false }), /funds were received/); assert.equal(order.enrolmentState, "PENDING");
});

test("approval refuses a mismatched amount and a repeated reference", async () => {
  await assert.rejects(() => approve({ verifiedAmount: "900" }), /must match one recorded payment/);
  await approve();
  order.enrolmentState = "PENDING"; order.paymentState = "AWAITING_REVIEW"; order.revision = 1;
  await assert.rejects(() => approve(), /already been used/);
});

test("an existing access expiry requires reconciliation before approval", async () => {
  order.accessEndsAt = new Date(Date.now() + 86_400_000);
  await assert.rejects(() => approve(), /existing access expiry/);
  assert.equal(order.enrolmentState, "PENDING");
  assert.equal(audits.length, 0);
});

test("without a plan the locked order amount still applies, and plan references cannot be reused", async () => {
  hasPlan = false;
  await assert.rejects(() => approve(), /does not match the locked order/);
  hasPlan = true; await approve();
  hasPlan = false; order.id = "other-order"; order.enrolmentState = "PENDING"; order.paymentState = "AWAITING_REVIEW"; order.revision = 1;
  await assert.rejects(() => approve({ orderId: "other-order", verifiedAmount: "3500" }), /already used to approve a monthly plan/);
});

test("access continues through the next due date and stops after it if unpaid", async () => {
  await approve();
  const beforeDue = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 10, 12));
  const afterDue = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 16, 12));
  assert.equal(await canAccess(order as any, beforeDue), true);
  assert.equal(await canAccess(order as any, afterDue), false);
});

test("a recorded first-period payment can approve a plan that starts next month", async () => {
  firstDue = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 1));
  await approve();
  assert.equal(await canAccess(order as any, now), true);
});
