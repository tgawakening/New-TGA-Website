/** No network or production database: provider calls are controlled doubles. */
import assert from "node:assert/strict";
import test, { before, beforeEach } from "node:test";
import type Stripe from "stripe";
import { installFakePrisma, table, tables, defaults, type Row } from "./fixtures/fake-prisma";
installFakePrisma();
for (const key of Object.keys(process.env)) if (key.startsWith("SIRAH_") || key === "RESEND_API_KEY") delete process.env[key];
process.env.NEXT_PUBLIC_APP_URL = "https://admin.example.test";
process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct-local-test";
let service: typeof import("../services/sirah-admin.service");
before(async () => { service = await import("../services/sirah-admin.service"); });
beforeEach(() => tables.clear());
function order() {
  table("course").push({ id: "course", slug: "seerah-course" });
  table("user").push({ id: "student", email: "student@example.test", fullName: "Synthetic Student", status: "ACTIVE" });
  const row: Row & { id: string } = { ...defaults.sirahOrder, id: "order", courseId: "course", userId: "student", reference: "TEST-ONLY", countryCode: "PK", countryName: "Pakistan", phoneE164: "+923001234567", batchCode: "beyond-chronology-2026", plan: "MONTHLY", currency: "PKR", amountMinor: 350000, totalMinor: 4200000, paidMinor: 350000, paidCount: 1, paymentState: "PAID", enrolmentState: "ACTIVE", method: "BANK_TRANSFER", programmeStart: new Date("2026-12-01T00:00:00Z"), programmeEnd: new Date("2027-12-01T00:00:00Z"), nextBillingAt: new Date("2027-01-01T00:00:00Z"), accessEndsAt: new Date("2027-01-01T00:00:00Z"), terms: { cancellationTiming: "PERIOD_END" }, revision: 2, createdAt: new Date(), updatedAt: new Date() };
  table("sirahOrder").push(row); return row;
}
test("admin manual cancellation stops renewals and preserves verified paid access and payment history", async () => {
  const row = order(); await service.actOnSirahOrder({ orderId: row.id, revision: 2, action: "CANCEL" }, "admin:synthetic");
  assert.ok(row.cancelledAt); assert.equal(row.nextBillingAt, null); assert.equal(row.enrolmentState, "ACTIVE"); assert.equal((row.accessEndsAt as Date).toISOString(), "2027-01-01T00:00:00.000Z"); assert.equal(row.paymentState, "PAID"); assert.equal(row.paidMinor, 350000);
  assert.ok(table("sirahAudit").some(a => a.action === "CANCELLED"));
});
test("stale admin cancellation cannot change the registration", async () => {
  const row = order(); await assert.rejects(service.actOnSirahOrder({ orderId: row.id, revision: 1, action: "CANCEL" }, "admin:synthetic"), /changed/); assert.equal(row.cancelledAt, null);
});
test("Stripe cancellation requires merchant, ownership and provider confirmation, and never invoices or refunds", async () => {
  const order = { id: "order", method: "STRIPE", providerSubscriptionId: "sub-test" };
  let confirmed = false, wrongOwner = false, refuse = false;
  const fake = { accounts: { retrieve: async () => ({ id: "acct-local-test" }) }, subscriptions: {
    retrieve: async () => ({ metadata: { sirahOrderId: wrongOwner ? "other" : order.id }, status: "active", cancel_at_period_end: confirmed }),
    update: async (_id: string, body: unknown) => { assert.deepEqual(body, { cancel_at_period_end: true }); if (!refuse) confirmed = true; },
    cancel: async () => { throw Error("Immediate cancellation must not run"); },
  } } as unknown as Stripe;
  await service.cancelSirahProvider(order, "PERIOD_END", fake); assert.equal(confirmed, true);
  confirmed = false; refuse = true; await assert.rejects(service.cancelSirahProvider(order, "PERIOD_END", fake), /not confirmed/);
  wrongOwner = true; await assert.rejects(service.cancelSirahProvider(order, "PERIOD_END", fake), /ownership/);
});
test("PayPal cancellation verifies stopped billing and refuses an unrelated subscription", async () => {
  const original = globalThis.fetch; let cancelled = false, wrongOwner = false;
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/v1/oauth2/token") return Response.json({ access_token: "synthetic-only" });
    if (path.endsWith("/cancel")) { assert.equal(init?.method, "POST"); cancelled = true; return new Response(null, { status: 204 }); }
    if (path === "/v1/billing/subscriptions/sub-test") return Response.json({ custom_id: wrongOwner ? "other" : "order", plan_id: "plan-test", status: cancelled ? "CANCELLED" : "ACTIVE" });
    throw Error("Unexpected provider request");
  };
  try {
    await service.cancelSirahProvider({ id: "order", method: "PAYPAL", providerSubscriptionId: "sub-test", providerPlanId: "plan-test" }, "PERIOD_END");
    assert.equal(cancelled, true); wrongOwner = true;
    await assert.rejects(service.cancelSirahProvider({ id: "order", method: "PAYPAL", providerSubscriptionId: "sub-test", providerPlanId: "plan-test" }, "PERIOD_END"), /ownership/);
  } finally { globalThis.fetch = original; }
});
