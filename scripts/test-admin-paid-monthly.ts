import assert from "node:assert/strict";
import { before, beforeEach, mock, test } from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Prisma } from "@prisma/client";

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
class TestError extends Error { constructor(message: string, public status = 400) { super(message); } }
type Payment = { id: string; orderId: string; periodId: string | null; amountMinor: number; currency: string; receivedAt: Date; method: string };
type Period = { id: string; planId: string; periodMonth: string; dueAt: Date; amountMinor: number; arrearsPartMinor: number };
let order: Record<string, unknown>, plan: Record<string, unknown> | null, payments: Payment[], periods: Period[], confirmed: Record<string, unknown> | null;
const tx = {
  sirahCohort: { findUnique: async () => null },
  user: { findUnique: async () => null, create: async () => ({ id: "user", status: "ACTIVE" }) },
  sirahOrder: { findUnique: async () => null },
  sirahLedgerPayment: {
    create: async ({ data }: { data: Omit<Payment, "id" | "periodId"> }) => { const payment = { id: "payment", periodId: null, ...data }; payments.push(payment); return payment; },
    findMany: async () => payments.filter(payment => payment.periodId === null),
    updateMany: async ({ where, data }: { where: { id: string; periodId: null }; data: { periodId: string } }) => { const payment = payments.find(row => row.id === where.id && row.periodId === null); if (!payment) return { count: 0 }; payment.periodId = data.periodId; return { count: 1 }; },
  },
  sirahPaymentPlan: {
    findUnique: async () => plan && ({ ...plan, periods: periods.map(period => ({ ...period, payments: payments.filter(payment => payment.periodId === period.id) })) }),
    create: async ({ data }: { data: Record<string, unknown> }) => { plan = { id: "plan", ...data }; return plan; },
    update: async ({ data }: { data: Record<string, unknown> }) => { plan = { ...plan!, ...data }; return plan; },
  },
  sirahPaymentPeriod: { create: async ({ data }: { data: Omit<Period, "id"> }) => { const period = { id: `period-${periods.length}`, ...data }; periods.push(period); return period; } },
};
mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: { sirahCohort: { findMany: async () => [] } } } });
mock.module(file("../services/sirah-registration.service.ts"), { namedExports: {
  SirahError: TestError, ensureSirahCourse: async () => ({ id: "course" }),
  createSirahOrderRecord: async (_tx: unknown, data: Record<string, unknown>) => { order = { id: "order", reference: "REF", ...data }; return order; },
  auditSirah: async () => {},
  jsonValue: (value: unknown) => value,
} });
mock.module(file("../services/sirah-confirmation.service.ts"), { namedExports: {
  serializable: async (work: (arg: typeof tx) => unknown) => work(tx),
  confirmSirahPaymentInTransaction: async (_tx: unknown, input: Record<string, unknown>) => { confirmed = input; order.paymentState = "PAID"; order.enrolmentState = "ACTIVE"; },
} });
mock.module(file("../lib/sirah/direct-upload.ts"), { namedExports: { readDirectUpload: async () => { throw new Error("unexpected upload"); }, verifyDirectUpload: async () => { throw new Error("unexpected upload"); } } });
mock.module(file("../services/sirah-receipts.service.ts"), { namedExports: { validateSirahReceipt: async () => { throw new Error("unexpected receipt"); } } });
let create: typeof import("../services/sirah-admin-paid-registration.service").createAdminPaidRegistration;
let snapshot: typeof import("../services/sirah-payment-plan.service").planSnapshot;
let savePlan: typeof import("../services/sirah-payment-plan.service").savePaymentPlan;
before(async () => { ({ createAdminPaidRegistration: create } = await import("../services/sirah-admin-paid-registration.service")); ({ planSnapshot: snapshot, savePaymentPlan: savePlan } = await import("../services/sirah-payment-plan.service")); });
beforeEach(() => { order = {}; plan = null; payments = []; periods = []; confirmed = null; });
const localDate = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
const base = { fullName: "Test Student", email: "student@example.test", phone: "03001234567", country: "PK", cohort: "beyond-chronology-2026", amount: "1500", method: "CASH" as const, paymentDate: localDate, scope: "00000000-0000-4000-8000-000000000000" };
test("monthly add-registration makes a plan and links its received payment to month one", async () => {
  await create({ ...base, plan: "MONTHLY" }, "admin:test");
  assert.equal(order.ledgerFeeMinor, null); assert.equal(order.ledgerFeeCurrency, null);
  assert.equal(order.paymentState, "PAID"); assert.equal(order.enrolmentState, "ACTIVE");
  assert.ok(plan); const created = plan as unknown as { monthlyMinor: number; billingDay: number; firstDueAt: Date };
  assert.equal(created.monthlyMinor, 150000); assert.equal(created.billingDay, 7); assert.equal(created.firstDueAt.toISOString().slice(0, 10), `${localDate.slice(0, 7)}-07`);
  assert.equal(periods[0].periodMonth, localDate.slice(0, 7)); assert.equal(periods[0].dueAt.toISOString().slice(0, 10), `${localDate.slice(0, 7)}-07`);
  assert.equal(payments.length, 1); assert.equal(payments[0].periodId, periods[0].id); assert.equal(payments[0].amountMinor, 150000); assert.equal(payments[0].method, "CASH"); assert.equal(payments[0].receivedAt.toISOString().slice(0, 10), localDate);
  const view = await snapshot(tx as unknown as Prisma.TransactionClient, "order");
  assert.equal(view?.periods[0].status, "PAID"); assert.equal(view?.periods[0].paidMinor, 150000);
  assert.equal(view?.periods[1].paidMinor, 0); assert.equal(view?.periods[1].amountMinor, 150000);
});
test("one-off add-registration keeps the original fee and unlinked payment", async () => {
  await create({ ...base, plan: "ANNUAL" }, "admin:test");
  assert.equal(order.ledgerFeeMinor, 150000); assert.equal(order.ledgerFeeCurrency, "PKR"); assert.equal(plan, null); assert.equal(payments[0].periodId, null);
});

test("duplicate and oversized payments leave the new plan and first period intact", async () => {
  const firstDue = new Date().toISOString().slice(0, 7) + "-01";
  payments = [
    { id: "real", orderId: "order", periodId: null, amountMinor: 150000, currency: "PKR", receivedAt: new Date(firstDue), method: "CASH" },
    { id: "duplicate", orderId: "order", periodId: null, amountMinor: 150000, currency: "PKR", receivedAt: new Date(firstDue), method: "CASH" },
    { id: "oversized", orderId: "order", periodId: null, amountMinor: 200000, currency: "PKR", receivedAt: new Date(firstDue), method: "CASH" },
  ];
  const saved = await savePlan(tx as unknown as Prisma.TransactionClient, "order", "PKR", { monthly: "1500", arrearsPart: "0", billingDay: 1, firstDue, openingArrears: "0" });
  assert.ok(plan); assert.equal(periods.length, 1);
  assert.equal(payments[0].periodId, periods[0].id);
  assert.equal(payments[1].periodId, null); assert.equal(payments[2].periodId, null);
  assert.deepEqual(saved.reconciliation, { linkedCount: 1, unlinkedCount: 2 });
  assert.equal((await snapshot(tx as unknown as Prisma.TransactionClient, "order"))?.periods[0].status, "PAID");
});

test("removing a linked payment makes its period due again", async () => {
  const firstDue = new Date().toISOString().slice(0, 7) + "-01";
  payments = [{ id: "payment", orderId: "order", periodId: null, amountMinor: 150000, currency: "PKR", receivedAt: new Date(firstDue), method: "CASH" }];
  await savePlan(tx as unknown as Prisma.TransactionClient, "order", "PKR", { monthly: "1500", arrearsPart: "0", billingDay: 1, firstDue, openingArrears: "0" });
  assert.equal((await snapshot(tx as unknown as Prisma.TransactionClient, "order"))?.outstandingMinor, 0);
  payments.splice(0, 1);
  const updated = await snapshot(tx as unknown as Prisma.TransactionClient, "order");
  assert.equal(updated?.outstandingMinor, 150000);
  assert.notEqual(updated?.periods[0].status, "PAID");
  assert.equal(updated?.periods[0].paidMinor, 0);
});

test("an oversized payment does not prevent a later fitting payment from covering a period", async () => {
  const firstDue = new Date().toISOString().slice(0, 7) + "-01";
  payments = [
    { id: "large", orderId: "order", periodId: null, amountMinor: 200000, currency: "PKR", receivedAt: new Date(firstDue), method: "CASH" },
    { id: "fit", orderId: "order", periodId: null, amountMinor: 150000, currency: "PKR", receivedAt: new Date(firstDue), method: "CASH" },
  ];
  const saved = await savePlan(tx as unknown as Prisma.TransactionClient, "order", "PKR", { monthly: "1500", arrearsPart: "0", billingDay: 1, firstDue, openingArrears: "0" });
  assert.equal(payments[0].periodId, null); assert.equal(payments[1].periodId, periods[0].id);
  assert.deepEqual(saved.reconciliation, { linkedCount: 1, unlinkedCount: 1 });
});

const monthlyTerms = { version: "TEST-MONTHLY-TERMS", commitment: "c", cancellation: "c", refund: "r", access: "a", tax: "t", cancellationTiming: "IMMEDIATE", failedPaymentAccess: "KEEP", refundAccess: "REVOKE", refundBilling: "CANCEL" };
test("a flat agreed monthly add-registration (any amount, bank transfer / JazzCash / EasyPaisa) has no plan, keeps the amount on the order, locks the monthly terms and starts the cycle on the payment date", async (t) => {
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
  t.after(() => { delete process.env.SIRAH_MONTHLY_TERMS_JSON; });
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"] as const)
    for (const amount of ["3500", "3000", "2250", "2000", "1000"]) {
      order = {}; plan = null; payments = []; periods = []; confirmed = null;
      await create({ ...base, plan: "MONTHLY", method, amount }, "admin:test");
      const minor = Number(amount) * 100;
      assert.equal(plan, null, `${method} ${amount}`); assert.equal(periods.length, 0);
      assert.equal(order.amountMinor, minor, "the agreed amount is the order's amount"); assert.equal(order.totalMinor, minor * 12);
      assert.equal(payments.length, 1); assert.equal(payments[0].periodId, null); assert.equal(payments[0].amountMinor, minor); assert.equal(payments[0].method, method);
      assert.equal(order.pricingVersion, "admin-paid-registration-v1");
      assert.equal((order.terms as { version: string }).version, "TEST-MONTHLY-TERMS");
      const input = confirmed as Record<string, unknown> | null;
      assert.equal(input?.provider, method); assert.equal(input?.amountMinor, minor);
      assert.equal((input?.cycleAnchorAt as Date).toISOString(), `${localDate}T12:00:00.000Z`);
      assert.equal((input?.receivedAt as Date).toISOString(), `${localDate}T12:00:00.000Z`);
    }
});

test("EasyPaisa at an agreed 2,250: no plan, 225000 on the order, locked terms, payment-date anchor", async (t) => {
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
  t.after(() => { delete process.env.SIRAH_MONTHLY_TERMS_JSON; });
  await create({ ...base, plan: "MONTHLY", method: "EASYPAISA", amount: "2250" }, "admin:test");
  assert.equal(plan, null); assert.equal(order.amountMinor, 225000); assert.equal(order.method, "EASYPAISA");
  assert.equal((order.terms as { version: string }).version, "TEST-MONTHLY-TERMS");
  assert.equal(((confirmed as Record<string, unknown>).cycleAnchorAt as Date).toISOString(), `${localDate}T12:00:00.000Z`);
});

test("a bank transfer monthly student at 3,000 is a flat agreed amount too: no plan", async (t) => {
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
  t.after(() => { delete process.env.SIRAH_MONTHLY_TERMS_JSON; });
  await create({ ...base, plan: "MONTHLY", method: "BANK_TRANSFER", amount: "3000" }, "admin:test");
  assert.equal(plan, null); assert.equal(order.amountMinor, 300000);
});

test("cash, other and card monthly students keep their plan", async (t) => {
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
  t.after(() => { delete process.env.SIRAH_MONTHLY_TERMS_JSON; });
  for (const method of ["CASH", "OTHER", "STRIPE"] as const) {
    order = {}; plan = null; payments = []; periods = []; confirmed = null;
    await create({ ...base, plan: "MONTHLY", method, amount: "3500" }, "admin:test");
    assert.ok(plan, method); assert.equal(order.terms, undefined, method);
    assert.equal(payments[0].periodId, periods[0].id);
  }
});

test("a flat agreed amount without configured monthly terms keeps the plan: the student could not pay in the LMS", async () => {
  delete process.env.SIRAH_MONTHLY_TERMS_JSON;
  await create({ ...base, plan: "MONTHLY", method: "BANK_TRANSFER", amount: "3500" }, "admin:test");
  assert.ok(plan); assert.equal(order.terms, undefined);
  assert.equal(payments[0].periodId, periods[0].id);
});
