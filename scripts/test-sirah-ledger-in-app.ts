/* A month for a student who pays it in the app (no plan, manual method, locked
 * terms) is never a ledger row, which would count it twice: the ledger box
 * credits it as an approval would (services/sirah-monthly-credit.service.ts,
 * tested in scripts/test-sirah-monthly-credit.ts), and needs the transfer
 * reference. Plan students and cash / other students are recorded as before;
 * EasyPaisa is a ledger method.
 *   node --experimental-test-module-mocks --conditions=react-server --import tsx --test scripts/test-sirah-ledger-in-app.ts */
import assert from "node:assert/strict";
import { before, beforeEach, mock, test } from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
class TestError extends Error { constructor(message: string, public status = 400) { super(message); } }
let order: { plan: string; method: string | null; terms: unknown };
let onPlan = false;
const payments: Record<string, unknown>[] = [];
const plan = { periods: [{ id: "period-a", periodMonth: "2026-11", amountMinor: 200000, paidMinor: 0 }] };
const db = {
  sirahOrder: {
    findUnique: async () => ({ id: "order-a", currency: "PKR" }),
    findUniqueOrThrow: async () => ({ currency: "PKR", ...order, paymentPlan: onPlan ? { id: "plan-a" } : null }),
  },
  sirahLedgerPayment: { create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `p${payments.length}`, ...data }; payments.push(row); return row; } },
};
mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: db } });
const staff = async () => ({ label: "admin:test", role: "SUPER_ADMIN" });
mock.module(file("../lib/sirah/http.ts"), { namedExports: {
  checkSirahOrigin: () => {}, privateJson: (body: unknown) => Response.json(body), sirahReadAccess: staff,
  sirahFullStudentStaff: staff, sirahFullAdmin: staff, sirahSuperAdmin: staff,
  sirahResponseError: (error: unknown) => Response.json({ error: (error as Error).message }, { status: error instanceof TestError ? error.status : 500 }),
} });
mock.module(file("../lib/audit/admin-log.ts"), { namedExports: { recordAdminAction: async () => {} } });
mock.module(file("../services/sirah-confirmation.service.ts"), { namedExports: { serializable: async (work: (tx: unknown) => unknown) => work(db) } });
mock.module(file("../services/sirah-settlement.service.ts"), { namedExports: { lockLedgerOrder: async () => {}, assertLedgerUnlocked: async () => {} } });
mock.module(file("../services/sirah-registration.service.ts"), { namedExports: { SirahError: TestError, auditSirah: async () => {} } });
mock.module(file("../services/sirah-agreed-fee.service.ts"), { namedExports: { getActiveFeeReduction: async () => null } });
mock.module(file("../services/sirah-billing-cycle.service.ts"), { namedExports: { sirahBillingCycle: async () => ({ billingDay: 7, graceDay: 15 }) } });
const credits: Record<string, unknown>[] = [];
mock.module(file("../services/sirah-monthly-credit.service.ts"), { namedExports: {
  isInAppMonthlyOrder: (o: { plan: string; method: string | null; terms: unknown }, hasPlan: boolean) => o.plan === "MONTHLY" && ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"].includes(o.method || "") && o.terms !== null && !hasPlan,
  creditMonthlyPayment: async (input: Record<string, unknown>) => { credits.push(input); return { eventId: "e", amountMinor: 200000, currency: "PKR", before: { paidCount: 1 }, after: { paidCount: 2 } }; },
  previewMonthlyCredit: async () => null,
} });
mock.module(file("../services/sirah-payment-plan.service.ts"), { namedExports: { freezePeriods: async () => (onPlan ? plan : null), planSnapshot: async () => null, savePaymentPlan: async () => {} } });
let post: typeof import("../app/api/admin/sirah/ledger/route").POST;
before(async () => { ({ POST: post } = await import("../app/api/admin/sirah/ledger/route")); });
beforeEach(() => { payments.length = 0; credits.length = 0; onPlan = false; order = { plan: "MONTHLY", method: "JAZZCASH", terms: { version: "T" } }; });
const record = (method: string, reference?: string) =>
  post(new Request("https://example.test/api/admin/sirah/ledger", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "order-a", action: "payment", amount: "2000", method, date: "2026-11-07", periodMonth: "2026-11", reference }) }));

test("a month for a student who pays in the app is credited as an approval, never a ledger row; it needs the reference", async () => {
  for (const orderMethod of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]) {
    order = { plan: "MONTHLY", method: orderMethod, terms: { version: "T" } };
    for (const method of ["BANK", "JAZZCASH", "EASYPAISA", "CASH", "OTHER"]) {
      const missing = await record(method);
      assert.equal(missing.status, 400, `${orderMethod} / ${method}`);
      assert.match((await missing.json()).error, /transaction reference.*Nothing was recorded/);
      const response = await record(method, `REF-${orderMethod}-${method}`);
      assert.equal(response.status, 200, `${orderMethod} / ${method}`);
      assert.deepEqual((await response.json()).credited, { before: { paidCount: 1 }, after: { paidCount: 2 } });
    }
  }
  assert.equal(payments.length, 0, "no ledger row");
  assert.equal(credits.length, 15);
  assert.deepEqual(credits[0], { orderId: "order-a", reference: "REF-BANK_TRANSFER-BANK", receivedDate: "2026-11-07", receivedVia: "BANK", amountMinor: 200000, note: null });
});

test("a student on a plan, without locked terms, or on cash / annual is recorded as before; EasyPaisa is a ledger method", async () => {
  onPlan = true;
  assert.equal((await record("EASYPAISA")).status, 200);
  assert.equal(payments[0].periodId, "period-a");
  assert.equal(payments[0].method, "EASYPAISA");
  onPlan = false;
  for (const value of [{ plan: "MONTHLY", method: "JAZZCASH", terms: null }, { plan: "MONTHLY", method: "CASH", terms: { version: "T" } }, { plan: "ANNUAL", method: "BANK_TRANSFER", terms: { version: "T" } }]) {
    order = value;
    assert.equal((await record("BANK")).status, 200, JSON.stringify(value));
  }
  assert.equal(payments.length, 4);
  assert.equal((await record("UNKNOWN")).status, 400);
});
