/* eslint-disable @typescript-eslint/no-explicit-any -- The isolated Prisma stand-in accepts dynamic query shapes. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
let cohort: { billingDay: number; graceDay: number } | null = null;
let overridePlan: Record<string, any> | null = null;
let order: Record<string, any>;
let audits: Record<string, any>[];
const entry = { id: "ledger-1", orderId: "order-1", periodId: "period-1", amountMinor: 100000, currency: "PKR", method: "JAZZCASH", receivedAt: due };
const plan = () => overridePlan ?? ({ id: "plan-1", orderId: "order-1", firstDueAt: firstDue, billingDay: 15, monthlyMinor: 100000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null,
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
  sirahLedgerPayment: { findMany: async ({ where }: any) => paid && (!where?.periodId || where.periodId === entry.periodId) ? [entry] : [], findUnique: async () => paid ? entry : null },
  sirahCohort: { findUnique: async () => cohort },
  sirahSettlement: { findFirst: async () => null },
  sirahPaymentEvent: { findUnique: async () => referenceUsed ? { orderId: "other", amountMinor: 100000, currency: "PKR", order: { reference: "OTHER" } } : null },
  sirahAudit: {
    findFirst: async ({ where }: any) => audits.find((a) => a.orderId === where.orderId && a.action === where.action) ?? null,
    findMany: async ({ where }: any) => audits.filter((a) => a.orderId === where.orderId && a.action === where.action),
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
  paid = true; hasPlan = true; referenceUsed = false; audits = []; firstDue = due; overridePlan = null; cohort = null; entry.periodId = "period-1"; entry.method = "JAZZCASH";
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


test("November payment approves in December grace and access stops at midnight after the 15th Pakistan time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10T12:00:00Z") });
  firstDue = new Date("2026-11-01T00:00:00Z");
  entry.receivedAt = new Date("2026-11-30T00:00:00Z");
  try {
    await approve();
    assert.equal(audits[0].detail.periodMonth, "2026-11");
    assert.equal(await canAccess(order as any, new Date("2026-12-15T18:59:59Z")), true);
    assert.equal(await canAccess(order as any, new Date("2026-12-15T19:00:00Z")), false);
  } finally { entry.receivedAt = due; }
});

test("audited correction keeps the approval evidence linked to the same payment", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10T12:00:00Z") });
  firstDue = new Date("2026-11-01T00:00:00Z"); entry.receivedAt = new Date("2026-11-30T00:00:00Z"); entry.periodId = "dec";
  const base = { id: "plan-1", orderId: "order-1", firstDueAt: firstDue, billingDay: 1, monthlyMinor: 100000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null };
  const period = (id: string, month: string) => ({ id, periodMonth: month, dueAt: new Date(`${month}-01T00:00:00Z`), amountMinor: 100000, arrearsPartMinor: 0, payments: entry.periodId === id ? [entry] : [] });
  try {
    overridePlan = { ...base, periods: [period("nov", "2026-11"), period("dec", "2026-12")] };
    await approve();
    entry.periodId = "nov"; overridePlan.periods = [period("nov", "2026-11"), period("dec", "2026-12")];
    assert.equal(await canAccess(order as any, new Date("2026-12-10T12:00:00Z")), false);
    audits.push({ orderId: "order-1", action: "LEDGER_PAYMENT_PERIOD_CORRECTED", detail: { paymentId: entry.id, fromPeriodId: "dec", toPeriodId: "nov" } });
    assert.equal(await canAccess(order as any, new Date("2026-12-10T12:00:00Z")), true);
    assert.equal(await canAccess(order as any, new Date("2026-12-15T19:00:00Z")), false);
  } finally { entry.receivedAt = due; }
});

// A November-first plan with one payment in November or December, as recorded for a real student.
const novemberPlan = (paidMonth: "2026-11" | "2026-12", billingDay = 1) => {
  entry.periodId = paidMonth; entry.receivedAt = new Date("2026-11-30T00:00:00Z");
  firstDue = new Date(Date.UTC(2026, 10, billingDay));
  overridePlan = { id: "plan-1", orderId: "order-1", firstDueAt: firstDue, billingDay, monthlyMinor: 100000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null,
    periods: ["2026-11", "2026-12"].map((id) => ({ id, periodMonth: id, dueAt: new Date(`${id}-${String(billingDay).padStart(2, "0")}T00:00:00Z`), amountMinor: 100000, arrearsPartMinor: 0, payments: id === paidMonth ? [entry] : [] })) };
};
const at = (value: string) => new Date(value);

test("moving an approved December payment to November keeps access through 15 December and keeps the approval", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at("2026-12-01T12:00:00Z") });
  try {
    novemberPlan("2026-12"); await approve();
    const approval = JSON.stringify(audits.find((a) => a.action === "MONTHLY_PLAN_ACCESS_APPROVED"));
    assert.equal(await canAccess(order as any, at("2026-12-20T12:00:00Z")), true);
    novemberPlan("2026-11");
    audits.push({ orderId: "order-1", action: "LEDGER_PAYMENT_PERIOD_CORRECTED", detail: { paymentId: entry.id, fromPeriodId: "2026-12", toPeriodId: "2026-11" } });
    assert.equal(JSON.stringify(audits.find((a) => a.action === "MONTHLY_PLAN_ACCESS_APPROVED")), approval);
    for (const [day, allowed] of [["2026-12-02T12:00:00Z", true], ["2026-12-08T12:00:00Z", true], ["2026-12-15T18:59:59Z", true], ["2026-12-15T19:00:00Z", false], ["2026-12-16T12:00:00Z", false]] as const)
      assert.equal(await canAccess(order as any, at(day)), allowed, day);
    assert.equal(order.enrolmentState, "ACTIVE"); assert.equal(order.paymentState, "PAID");
  } finally { entry.receivedAt = due; }
});

test("grace follows the cohort setting rather than a fixed day", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at("2026-12-01T12:00:00Z") });
  try {
    cohort = { billingDay: 10, graceDay: 20 };
    novemberPlan("2026-11"); await approve();
    assert.equal(await canAccess(order as any, at("2026-12-20T18:59:59Z")), true);
    assert.equal(await canAccess(order as any, at("2026-12-20T19:00:00Z")), false);
  } finally { entry.receivedAt = due; }
});

test("a plan due later than the grace day is not cut short", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at("2026-12-01T12:00:00Z") });
  try {
    novemberPlan("2026-11", 20); await approve();
    assert.equal(await canAccess(order as any, at("2026-12-20T12:00:00Z")), true);
    assert.equal(await canAccess(order as any, at("2026-12-21T12:00:00Z")), false);
  } finally { entry.receivedAt = due; }
});

test("students added as paid get the same grace without a plan approval, and their ledger payments extend access", async () => {
  // Their own first-payment access (until then) is over, so only the plan can allow it.
  Object.assign(order, { plan: "MONTHLY", paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1, paidMinor: 100000,
    programmeStart: at("2026-11-01T00:00:00Z"), programmeEnd: at("2027-11-07T00:00:00Z"), accessEndsAt: at("2026-12-01T00:00:00Z") });
  try {
    novemberPlan("2026-11");
    assert.equal(await canAccess(order as any, at("2026-12-15T18:59:59Z")), true);
    assert.equal(await canAccess(order as any, at("2026-12-15T19:00:00Z")), false);
    novemberPlan("2026-12");
    assert.equal(await canAccess(order as any, at("2026-12-28T12:00:00Z")), true);
    for (const change of [{ cancelledAt: at("2026-12-01T00:00:00Z") }, { archivedAt: at("2026-12-01T00:00:00Z") }, { paymentState: "REFUNDED" }, { paymentState: "REFUND_PENDING" }, { enrolmentState: "PENDING" }, { enrolmentState: "CANCELLED" }, { paidCount: 0 }])
      assert.equal(await canAccess({ ...order, ...change } as any, at("2026-12-28T12:00:00Z")), false, JSON.stringify(change));
    hasPlan = false;
    assert.equal(await canAccess(order as any, at("2026-12-10T12:00:00Z")), false);
  } finally { entry.receivedAt = due; }
});

test("a student's own longer access is never reduced by the plan", async () => {
  Object.assign(order, { plan: "MONTHLY", paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1, paidMinor: 100000,
    cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: at("2027-01-06T19:00:00Z"), programmeEnd: at("2027-12-06T19:00:00Z"), accessEndsAt: at("2027-01-15T19:00:00Z") });
  try {
    novemberPlan("2026-11");
    assert.equal(await canAccess(order as any, at("2027-01-15T18:59:59Z")), true);
    assert.equal(await canAccess(order as any, at("2027-01-15T19:00:00Z")), false);
    assert.equal(await canAccess({ ...order, method: "CASH", cycleFirstDueAt: null, accessEndsAt: null } as any, at("2027-02-20T12:00:00Z")), true);
  } finally { entry.receivedAt = due; }
});

test("a misconfigured cohort row never takes access from a paid student, and grace falls back to 7/15", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at("2026-12-01T12:00:00Z") });
  try {
    novemberPlan("2026-12"); await approve();
    cohort = { billingDay: 20, graceDay: 5 };
    assert.equal(await canAccess(order as any, at("2026-12-28T12:00:00Z")), true);
    Object.assign(order, { plan: "MONTHLY", paidCount: 1, programmeStart: at("2026-11-01T00:00:00Z") });
    assert.equal(await canAccess(order as any, at("2026-12-28T12:00:00Z")), true);
    novemberPlan("2026-11");
    assert.equal(await canAccess(order as any, at("2026-12-15T18:59:59Z")), true);
    assert.equal(await canAccess(order as any, at("2026-12-15T19:00:00Z")), false);
  } finally { entry.receivedAt = due; }
});

// Manual students may pay into either manual account whatever they chose at registration.
const referenceAuditId = (method: string, reference: string) => `plan:manual:${method}:${createHash("sha256").update(reference).digest("hex")}`;

test("a JazzCash registration paid by bank transfer for the period amount is approved and keeps access", async () => {
  order.method = "JAZZCASH"; entry.method = "BANK";
  await approve();
  assert.equal(order.enrolmentState, "ACTIVE"); assert.equal(order.paymentState, "PAID"); assert.equal(order.method, "JAZZCASH");
  assert.equal(audits.length, 1);
  assert.deepEqual([audits[0].detail.paymentId, audits[0].detail.method, audits[0].detail.registeredMethod, audits[0].detail.fundsConfirmed], ["ledger-1", "BANK_TRANSFER", "JAZZCASH", true]);
  assert.equal(await canAccess(order as any, now), true);
});

test("a bank transfer registration paid by JazzCash for the period amount is approved and keeps access", async () => {
  order.method = "BANK_TRANSFER"; entry.method = "JAZZCASH";
  await approve();
  assert.equal(order.enrolmentState, "ACTIVE"); assert.equal(order.method, "BANK_TRANSFER");
  assert.deepEqual([audits[0].detail.method, audits[0].detail.registeredMethod], ["JAZZCASH", "BANK_TRANSFER"]);
  assert.equal(await canAccess(order as any, now), true);
});

test("an amount matching no recorded payment in the eligible period is still refused, whatever the manual method", async () => {
  for (const [registered, recorded] of [["JAZZCASH", "BANK"], ["BANK_TRANSFER", "JAZZCASH"], ["JAZZCASH", "JAZZCASH"]]) {
    order.method = registered; entry.method = recorded;
    await assert.rejects(() => approve({ verifiedAmount: "900" }), /must match one recorded/, `${registered}/${recorded}`);
    await assert.rejects(() => approve({ verifiedAmount: "2000" }), /must match one recorded/, `${registered}/${recorded}`);
  }
  order.method = "JAZZCASH"; entry.method = "BANK"; paid = false;
  await assert.rejects(() => approve(), /fully paid/);
  paid = true;
  await assert.rejects(() => approve({ verifiedTransfer: false }), /funds were received/);
  assert.equal(audits.length, 0); assert.equal(order.enrolmentState, "PENDING");
});

test("cash, card and other ledger entries still cannot approve a manual plan", async () => {
  for (const recorded of ["CASH", "STRIPE", "OTHER"]) {
    entry.method = recorded;
    await assert.rejects(() => approve(), /must match one recorded/, recorded);
  }
  assert.equal(audits.length, 0); assert.equal(order.enrolmentState, "PENDING");
});

test("a reference already used under the other manual method cannot approve across methods", async () => {
  order.method = "JAZZCASH"; entry.method = "BANK";
  audits.push({ id: referenceAuditId("BANK_TRANSFER", "verified-reference"), orderId: "someone-else", action: "MONTHLY_PLAN_ACCESS_APPROVED", detail: {} });
  await assert.rejects(() => approve(), /already been used/);
  assert.equal(order.enrolmentState, "PENDING");
});

test("Stripe and PayPal registrations are still refused by approval, even with a matching recorded payment", async () => {
  for (const method of ["STRIPE", "PAYPAL"]) {
    for (const recorded of [method === "STRIPE" ? "STRIPE" : "OTHER", "BANK", "JAZZCASH"]) {
      order.method = method; entry.method = recorded;
      await assert.rejects(() => approve(), /Online payments cannot be approved/, `${method}/${recorded}`);
      await assert.rejects(() => approve({ manualMethod: "BANK_TRANSFER" }), /Online payments cannot be approved/, `${method}/${recorded}`);
    }
  }
  assert.equal(audits.length, 0); assert.equal(order.enrolmentState, "PENDING"); assert.equal(order.paymentState, "AWAITING_REVIEW");
});
