import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, mock } from "node:test";
import { activeFeeReduction } from "../lib/sirah/agreed-fee";
import { sirahAdminActionSchema } from "../lib/sirah/validation";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
class SirahError extends Error { constructor(message: string, public status = 400) { super(message); } }
const entries: { action: string; detail: unknown }[] = [];
let order: Record<string, unknown> & { amountMinor: number; totalMinor: number; revision: number } = { plan: "MONTHLY", paymentPlan: { id: "plan" }, id: "order", revision: 3, currency: "PKR", amountMinor: 100000, totalMinor: 1200000, ledgerFeeMinor: 1200000, ledgerFeeCurrency: "PKR" };
const payments = [{ id: "payment", amount: 100000 }];
const ledger = [{ id: "ledger", amount: 100000 }];
const plan = { monthlyMinor: 100000 };
const tx = {
  sirahAudit: { findMany: async () => entries },
  sirahOrder: { findUniqueOrThrow: async () => ({ ...order }), update: async ({ data }: { data: Record<string, unknown> }) => { order = { ...order, ...data, revision: order.revision + 1 }; } },
};
mock.module(file("../services/sirah-registration.service.ts"), { namedExports: {
  SirahError, auditSirah: async (_tx: unknown, _id: string, actor: string, action: string, detail: unknown) => { assert.equal(actor, "admin:owner"); entries.push({ action, detail }); },
} });
let service: typeof import("../services/sirah-agreed-fee.service");
before(async () => { service = await import("../services/sirah-agreed-fee.service"); });

test("clear action requires a reason with a 500-character limit", () => {
  const base = { orderId: "order", revision: 3, action: "CLEAR_REDUCED_FEE" };
  assert.equal(sirahAdminActionSchema.safeParse({ ...base, note: " " }).success, false);
  assert.equal(sirahAdminActionSchema.safeParse({ ...base, note: "a".repeat(501) }).success, false);
  assert.equal(sirahAdminActionSchema.safeParse({ ...base, note: "Approved correction" }).success, true);
});

test("clearing restores the first fee, empties the ledger fee and preserves the plan and payments", async () => {
  entries.length = 0;
  entries.push({ action: "AGREED_FEE_REDUCED", detail: { oldAmountMinor: 350000, oldTotalMinor: 4200000, currency: "PKR" } });
  entries.push({ action: "AGREED_FEE_REDUCED", detail: { oldAmountMinor: 200000, oldTotalMinor: 2400000, currency: "PKR" } });
  const before = JSON.stringify({ payments, ledger, plan });
  assert.equal((await service.clearAgreedFee(tx as never, "order", 3, "admin:owner", " Correction ")).cleared, true);
  assert.equal(order.amountMinor, 350000); assert.equal(order.totalMinor, 4200000); assert.equal(order.revision, 4);
  assert.equal(order.ledgerFeeMinor, null); assert.equal(order.ledgerFeeCurrency, null);
  assert.equal(JSON.stringify({ payments, ledger, plan }), before);
  assert.equal(entries.at(-1)?.action, "AGREED_FEE_CLEARED");
  assert.equal((entries.at(-1)?.detail as { reason: string }).reason, "Correction");
  assert.equal((entries.at(-1)?.detail as { previousLedgerFeeMinor: number }).previousLedgerFeeMinor, 1200000);
  assert.equal((entries.at(-1)?.detail as { previousLedgerFeeCurrency: string }).previousLedgerFeeCurrency, "PKR");
  assert.equal(activeFeeReduction(entries), null);
  entries.push({ action: "AGREED_FEE_REDUCED", detail: { oldAmountMinor: 350000, oldTotalMinor: 4200000, currency: "PKR" } });
  assert.equal(activeFeeReduction(entries), entries.at(-1));
});

test("stale revision and invalid or missing history do not change the order", async () => {
  const before = { ...order };
  await assert.rejects(() => service.clearAgreedFee(tx as never, "order", 3, "admin:owner", "reason"), /changed/);
  entries.length = 0;
  await assert.rejects(() => service.clearAgreedFee(tx as never, "order", 4, "admin:owner", "reason"), /no active/);
  entries.push({ action: "AGREED_FEE_REDUCED", detail: { oldAmountMinor: 123 } });
  await assert.rejects(() => service.clearAgreedFee(tx as never, "order", 4, "admin:owner", "reason"), /cannot be safely restored/);
  assert.deepEqual(order, before);
});
