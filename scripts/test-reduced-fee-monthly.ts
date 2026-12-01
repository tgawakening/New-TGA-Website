/* eslint-disable @typescript-eslint/no-explicit-any -- The isolated Prisma stand-in accepts dynamic query shapes. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
let order: Record<string, any>;
let audits: Record<string, any>[];
let linkOpen = false;
const db: any = {
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  sirahOrder: {
    findUnique: async () => ({ ...order, events: [] }),
    findUniqueOrThrow: async () => ({ ...order, events: [], ledgerPayments: [], settlements: [], paymentPlan: null }),
    update: async ({ data }: any) => { Object.assign(order, { ...data, revision: order.revision + 1 }); return order; },
  },
  sirahAudit: {
    findMany: async ({ where }: any) => audits.filter((a) => where.action.in.includes(a.action)),
    create: async ({ data }: any) => { audits.push(data); return data; },
  },
};
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: db } });
mock.module(file("../services/sirah-settlement.service.ts"), { namedExports: { lockLedgerOrder: async () => {}, assertLedgerUnlocked: async () => { if (linkOpen) throw new Error("A balance payment link is open."); } } });
let act: typeof import("../services/sirah-admin.service").actOnSirahOrder;
before(async () => { ({ actOnSirahOrder: act } = await import("../services/sirah-admin.service")); });
beforeEach(() => {
  audits = []; linkOpen = false;
  order = { id: "order-1", method: "JAZZCASH", currency: "PKR", countryCode: "PK", plan: "MONTHLY", amountMinor: 350000, totalMinor: 4200000, ledgerFeeMinor: 999, ledgerFeeCurrency: "PKR",
    paymentState: "AWAITING_REVIEW", enrolmentState: "PENDING", revision: 1, paidCount: 0, paidMinor: 0, archivedAt: null, cancelledAt: null, providerOrderId: null, providerSubscriptionId: null };
});
const reduce = (amount = "1000") => act({ action: "REDUCE_FEE", orderId: "order-1", revision: order.revision, verifiedAmount: amount, note: "Agreed reduction" } as any, "admin");
const clear = () => act({ action: "CLEAR_REDUCED_FEE", orderId: "order-1", revision: order.revision, note: "Correction" } as any, "admin");

test("reducing a monthly fee never stores a 12-month ledger fee, and audits the old one", async () => {
  await reduce();
  assert.equal(order.amountMinor, 100000);
  assert.equal(order.ledgerFeeMinor, null); assert.equal(order.ledgerFeeCurrency, null);
  const { detail } = audits.find((a) => a.action === "AGREED_FEE_REDUCED")!;
  assert.equal(detail.oldLedgerFeeMinor, 999); assert.equal(detail.newLedgerFeeMinor, null); assert.equal(detail.newAmountMinor, 100000);
});

test("reducing a one-off fee still sets its ledger fee", async () => {
  Object.assign(order, { plan: "ANNUAL", amountMinor: 3240000, totalMinor: 3240000 });
  await reduce("12000");
  assert.equal(order.ledgerFeeMinor, 1200000); assert.equal(order.ledgerFeeCurrency, "PKR");
});

test("clearing a reduction leaves the ledger fee empty, including one stored before this change", async () => {
  await reduce();
  Object.assign(order, { ledgerFeeMinor: 1200000, ledgerFeeCurrency: "PKR" });
  await clear();
  assert.equal(order.ledgerFeeMinor, null); assert.equal(order.ledgerFeeCurrency, null);
  assert.equal(order.amountMinor, 350000); assert.equal(order.totalMinor, 4200000);
  assert.equal(audits.find((a) => a.action === "AGREED_FEE_CLEARED")!.detail.previousLedgerFeeMinor, 1200000);
});

test("a fee cannot be cleared while a balance payment link is open", async () => {
  await reduce(); linkOpen = true;
  await assert.rejects(clear, /balance payment link/);
  assert.equal(order.amountMinor, 100000);
});
