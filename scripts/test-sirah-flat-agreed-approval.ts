/* A flat agreed monthly student pays their own agreed amount in the LMS and
 * staff approve it: one RENEWAL event at the order's amount, paid count and
 * next billing date advance once, no ledger row, revenue counts it once.
 * In-memory only: no database, payment provider, or email calls.
 *   npm run test:sirah-flat-agreed-approval */
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
import { dueAfterPayments } from "../lib/sirah/billing-cycle";
import { sirahOrderReceivedMoney } from "../lib/sirah/course-revenue";
import { sirahEvidenceSchema } from "../lib/sirah/validation";
installFakePrisma();

let add: typeof import("../services/sirah-admin-paid-registration.service");
let admin: typeof import("../services/sirah-admin.service");
let receipts: typeof import("../services/sirah-receipts.service");
before(async () => {
  add = await import("../services/sirah-admin-paid-registration.service");
  admin = await import("../services/sirah-admin.service");
  receipts = await import("../services/sirah-receipts.service");
});
const monthlyTerms = { version: "TEST-MONTHLY-TERMS", commitment: "c", cancellation: "c", refund: "r", access: "a", tax: "t", cancellationTiming: "IMMEDIATE", failedPaymentAccess: "KEEP", refundAccess: "REVOKE", refundBilling: "CANCEL" };
beforeEach(() => {
  tables.clear();
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
});

type Order = Record<string, unknown> & { id: string; userId: string; revision: number; paidCount: number; amountMinor: number; nextBillingAt: Date | null; cycleBillingDay: number | null; cycleGraceDay: number | null; cycleFirstDueAt: Date | null };
const paymentDate = () => new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);

async function addStudent(method: "BANK_TRANSFER" | "JAZZCASH" | "EASYPAISA", amount: string, email = `${randomUUID()}@example.test`) {
  const { id } = await add.createAdminPaidRegistration(
    { fullName: "Flat Student", email, phone: "03001234567", country: "PK", cohort: "beyond-chronology-2026", plan: "MONTHLY", amount, method, paymentDate: paymentDate(), scope: randomUUID() },
    "admin:test",
  );
  return table("sirahOrder").find((row) => row.id === id) as Order;
}

/** The month falls due (as the sweep marks it) and the student sends their
 * receipt from "Pay this month", through the real evidence path. */
async function payInApp(order: Order, amount: string) {
  order.paymentState = "UNPAID";
  order.revision += 1;
  const input = sirahEvidenceSchema.parse({
    revision: order.revision, method: order.method, route: "UPLOAD", payerName: "Flat Student",
    transactionReference: `TX-${randomUUID()}`, paymentDate: new Date().toISOString().slice(0, 10), amount,
  });
  const receipt = { data: new Uint8Array(0), filename: "receipt.pdf", mime: "application/pdf", sha256: randomUUID(), storageKey: null };
  await receipts.submitSirahEvidence(order.id, order.userId, input, receipt, "TEST-MONTHLY-TERMS");
  assert.equal(order.paymentState, "AWAITING_REVIEW");
  return input.transactionReference!;
}

const approve = (order: Order, extra: Record<string, unknown> = {}) =>
  admin.actOnSirahOrder({ action: "APPROVE", orderId: order.id, revision: order.revision, verifiedTransfer: true, ...extra } as Parameters<typeof admin.actOnSirahOrder>[0], "admin:test");

const revenueOf = (orderId: string) => {
  const { received, ambiguous } = sirahOrderReceivedMoney(
    table("sirahPaymentEvent").filter((row) => row.orderId === orderId) as Parameters<typeof sirahOrderReceivedMoney>[0],
    table("sirahLedgerPayment").filter((row) => row.orderId === orderId) as Parameters<typeof sirahOrderReceivedMoney>[1],
  );
  return { received: received.reduce((sum, item) => sum + item.amountMinor, 0), ambiguous: ambiguous.reduce((sum, item) => sum + item.amountMinor, 0) };
};

for (const [method, amount, minor] of [["JAZZCASH", "2000", 200000], ["EASYPAISA", "2250", 225000], ["BANK_TRANSFER", "1000", 100000]] as const) {
  test(`${method} at an agreed ${amount}: paid in the app, approved once at that amount, no ledger row, revenue once`, async () => {
    const order = await addStudent(method, amount);
    assert.equal(order.amountMinor, minor);
    assert.equal(table("sirahPaymentPlan").length, 0);
    const firstDue = order.nextBillingAt!.toISOString();
    assert.equal(firstDue, dueAfterPayments(order as Parameters<typeof dueAfterPayments>[0], 1)?.toISOString());
    const reference = await payInApp(order, amount);
    await approve(order, { transactionReference: reference });
    assert.equal(order.paymentState, "PAID");
    assert.equal(order.enrolmentState, "ACTIVE");
    assert.equal(order.paidCount, 2);
    assert.equal(order.paidMinor, minor * 2);
    assert.equal(order.nextBillingAt!.toISOString(), dueAfterPayments(order as Parameters<typeof dueAfterPayments>[0], 2)?.toISOString(), "one cycle on");
    assert.notEqual(order.nextBillingAt!.toISOString(), firstDue);
    const events = table("sirahPaymentEvent").filter((row) => row.orderId === order.id);
    assert.deepEqual(events.map((row) => [row.kind, row.amountMinor, row.provider]), [["FIRST", minor, method], ["RENEWAL", minor, method]]);
    assert.equal(table("sirahLedgerPayment").filter((row) => row.orderId === order.id).length, 1, "only the add-registration row");
    assert.deepEqual(revenueOf(order.id), { received: minor * 2, ambiguous: 0 });
    // Approving the same transfer again is a recognised duplicate: nothing more is counted.
    await approve(order, { transactionReference: reference, revision: order.revision - 1 });
    assert.equal(order.paidCount, 2);
    assert.equal(table("sirahPaymentEvent").filter((row) => row.orderId === order.id).length, 2);
    assert.deepEqual(revenueOf(order.id), { received: minor * 2, ambiguous: 0 });
  });
}

test("paying the catalogue 3,500 instead of the agreed 2,000 is refused and nothing is recorded", async () => {
  const order = await addStudent("JAZZCASH", "2000");
  const reference = await payInApp(order, "3500");
  await assert.rejects(() => approve(order, { transactionReference: reference, verifiedAmount: "3500", currency: "PKR" }), /does not match the locked order/);
  assert.equal(order.paidCount, 1);
  assert.equal(order.paymentState, "AWAITING_REVIEW");
  assert.equal(table("sirahPaymentEvent").filter((row) => row.orderId === order.id).length, 1);
  assert.equal(table("sirahLedgerPayment").filter((row) => row.orderId === order.id).length, 1);
});

test("a fee-reduced student's second month approves through the plain confirmation: no ledger row, still a real reference", async () => {
  const order = await addStudent("BANK_TRANSFER", "2000");
  // The reduction is in force (it was agreed before the first payment).
  table("sirahAudit").push({ id: randomUUID(), orderId: order.id, actor: "admin:test", action: "AGREED_FEE_REDUCED", detail: { oldAmountMinor: 350000, newAmountMinor: 200000 }, createdAt: new Date(0) });
  const reference = await payInApp(order, "2000");
  // An internal review reference is not accepted for a reduced fee.
  table("sirahAudit").filter((row) => row.orderId === order.id && row.action === "EVIDENCE_SUBMITTED").forEach((row) => { (row.detail as Record<string, unknown>).transactionReference = ""; });
  await assert.rejects(() => approve(order), /actual transfer transaction reference/);
  await approve(order, { transactionReference: reference });
  assert.equal(order.paidCount, 2);
  assert.equal(table("sirahLedgerPayment").filter((row) => row.orderId === order.id).length, 1, "no second ledger row");
  assert.deepEqual(revenueOf(order.id), { received: 400000, ambiguous: 0 });
});

test("a student still on a ledger plan: an in-app month is refused with 'migrate first', nothing recorded", async () => {
  delete process.env.SIRAH_MONTHLY_TERMS_JSON; // no terms to lock: the add flow keeps the plan
  const order = await addStudent("BANK_TRANSFER", "2000");
  assert.equal(table("sirahPaymentPlan").length, 1);
  order.paymentState = "AWAITING_REVIEW";
  order.revision += 1;
  await assert.rejects(() => approve(order, { transactionReference: "TX-PLAN", verifiedAmount: "2000", currency: "PKR" }), (error: Error & { status?: number }) =>
    /still on a monthly ledger plan/.test(error.message) && /Migrate them off the plan first/.test(error.message) && error.status === 409);
  assert.equal(order.paidCount, 1);
  assert.equal(table("sirahPaymentEvent").filter((row) => row.orderId === order.id).length, 1);
});

test("EasyPaisa submissions can be rejected for resubmission like bank and JazzCash", async () => {
  const order = await addStudent("EASYPAISA", "2250");
  await payInApp(order, "2250");
  await admin.actOnSirahOrder({ action: "REJECT", orderId: order.id, revision: order.revision, note: "Unreadable receipt" } as Parameters<typeof admin.actOnSirahOrder>[0], "admin:test");
  assert.equal(order.paymentState, "REJECTED");
  assert.equal(order.paidCount, 1);
});
