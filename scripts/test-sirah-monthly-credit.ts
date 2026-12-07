/* Staff credit a month an agreed monthly student (no ledger plan) paid outside
 * the app: one RENEWAL event at the agreed amount, paid count and next billing
 * one cycle on, no ledger row, revenue once; the same reference never credits
 * twice. In-memory only: no database, payment provider, or email calls.
 *   npm run test:sirah-monthly-credit */
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
import { dueAfterPayments } from "../lib/sirah/billing-cycle";
import { sirahOrderReceivedMoney } from "../lib/sirah/course-revenue";
installFakePrisma();

let add: typeof import("../services/sirah-admin-paid-registration.service");
let admin: typeof import("../services/sirah-admin.service");
let credit: typeof import("../services/sirah-monthly-credit.service");
before(async () => {
  add = await import("../services/sirah-admin-paid-registration.service");
  admin = await import("../services/sirah-admin.service");
  credit = await import("../services/sirah-monthly-credit.service");
});
const monthlyTerms = { version: "TEST-MONTHLY-TERMS", commitment: "c", cancellation: "c", refund: "r", access: "a", tax: "t", cancellationTiming: "IMMEDIATE", failedPaymentAccess: "KEEP", refundAccess: "REVOKE", refundBilling: "CANCEL" };
beforeEach(() => {
  tables.clear();
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
});

type Order = Record<string, unknown> & { id: string; revision: number; paidCount: number; paidMinor: number; amountMinor: number; nextBillingAt: Date | null; accessEndsAt: Date | null };
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

async function addStudent(method: "JAZZCASH" | "EASYPAISA" | "BANK_TRANSFER" = "JAZZCASH", amount = "2250") {
  const { id } = await add.createAdminPaidRegistration(
    { fullName: "Flat Student", email: `${randomUUID()}@example.test`, phone: "03001234567", country: "PK", cohort: "beyond-chronology-2026", plan: "MONTHLY", amount, method, paymentDate: daysAgo(3), scope: randomUUID() },
    "admin:test",
  );
  const order = table("sirahOrder").find((row) => row.id === id) as Order;
  assert.equal(table("sirahPaymentPlan").length, 0, "flat agreed: no ledger plan");
  return order;
}
const eventsOf = (id: string) => table("sirahPaymentEvent").filter((row) => row.orderId === id);
const ledgerOf = (id: string) => table("sirahLedgerPayment").filter((row) => row.orderId === id);
const revenueOf = (id: string) => {
  const { received, ambiguous } = sirahOrderReceivedMoney(
    eventsOf(id) as Parameters<typeof sirahOrderReceivedMoney>[0],
    ledgerOf(id) as Parameters<typeof sirahOrderReceivedMoney>[1],
  );
  return { received: received.reduce((sum, item) => sum + item.amountMinor, 0), ambiguous: ambiguous.reduce((sum, item) => sum + item.amountMinor, 0) };
};

test("a credited month: one RENEWAL at the agreed amount, paid count and dates one cycle on, no ledger row, revenue once", async () => {
  const order = await addStudent();
  const ledgerBefore = ledgerOf(order.id).length;
  const preview = await credit.previewMonthlyCredit(order.id);
  assert.equal(preview.blocker, null);
  assert.equal(preview.after?.paidCount, 2);

  const date = daysAgo(1);
  const result = await credit.creditMonthlyPayment({ orderId: order.id, reference: "7417", receivedDate: date, receivedVia: "JAZZCASH", amountMinor: 225000, note: "Sent on WhatsApp" }, "admin:test");
  assert.equal(order.paidCount, 2);
  assert.equal(order.paidMinor, 450000);
  assert.equal(order.paymentState, "PAID");
  assert.equal(order.enrolmentState, "ACTIVE");
  assert.equal(order.nextBillingAt!.toISOString(), dueAfterPayments(order as Parameters<typeof dueAfterPayments>[0], 2)?.toISOString(), "one cycle on");
  assert.deepEqual(result.after, preview.after, "the dry-run preview is what was applied");
  assert.equal(order.accessEndsAt!.toISOString(), preview.after!.accessEndsAt);

  const events = eventsOf(order.id);
  assert.deepEqual(events.map((row) => [row.kind, row.amountMinor, row.provider]), [["FIRST", 225000, "JAZZCASH"], ["RENEWAL", 225000, "JAZZCASH"]]);
  assert.equal((events[1].createdAt as Date).toISOString().slice(0, 10), date, "dated the day it was received");
  assert.equal(ledgerOf(order.id).length, ledgerBefore, "no ledger row");
  assert.deepEqual(revenueOf(order.id), { received: 450000, ambiguous: 0 });

  const audit = table("sirahAudit").find((row) => row.orderId === order.id && row.action === credit.MONTHLY_CREDIT_ACTION);
  assert.ok(audit);
  assert.equal((audit.detail as Record<string, unknown>).reference, "7417");
  assert.equal((audit.detail as Record<string, unknown>).receivedDate, date);
});

test("a second credit on the same reference is refused and nothing changes", async () => {
  const order = await addStudent();
  await credit.creditMonthlyPayment({ orderId: order.id, reference: "7417", receivedDate: daysAgo(1) }, "admin:test");
  const snapshot = { paidCount: order.paidCount, next: order.nextBillingAt!.toISOString(), events: eventsOf(order.id).length };
  await assert.rejects(
    () => credit.creditMonthlyPayment({ orderId: order.id, reference: " 7417 ", receivedDate: daysAgo(1) }, "admin:test"),
    (error: Error & { status?: number }) => /already been used/.test(error.message) && error.status === 409,
  );
  // Nor can another student's month use it.
  const other = await addStudent();
  await assert.rejects(() => credit.creditMonthlyPayment({ orderId: other.id, reference: "7417", receivedDate: daysAgo(1) }, "admin:test"), /already been used/);
  assert.deepEqual({ paidCount: order.paidCount, next: order.nextBillingAt!.toISOString(), events: eventsOf(order.id).length }, snapshot);
  assert.equal(other.paidCount, 1);
  assert.deepEqual(revenueOf(order.id), { received: 450000, ambiguous: 0 });
});

test("a reference already used by an in-app receipt approval cannot credit again", async () => {
  const order = await addStudent();
  order.paymentState = "AWAITING_REVIEW";
  order.revision += 1;
  await admin.actOnSirahOrder({ action: "APPROVE", orderId: order.id, revision: order.revision, verifiedTransfer: true, transactionReference: "TX-APPROVED" } as Parameters<typeof admin.actOnSirahOrder>[0], "admin:test");
  assert.equal(order.paidCount, 2);
  await assert.rejects(() => credit.creditMonthlyPayment({ orderId: order.id, reference: "TX-APPROVED", receivedDate: daysAgo(1) }, "admin:test"), /already been used/);
  assert.equal(order.paidCount, 2);
});

test("refused with a reason, nothing recorded: a receipt awaiting review, the wrong amount, a future date", async () => {
  const order = await addStudent();
  order.paymentState = "AWAITING_REVIEW";
  assert.match((await credit.previewMonthlyCredit(order.id)).blocker ?? "", /waiting for review/);
  await assert.rejects(() => credit.creditMonthlyPayment({ orderId: order.id, reference: "R-1", receivedDate: daysAgo(1) }, "admin:test"), /waiting for review.*Nothing was recorded/);
  order.paymentState = "UNPAID"; // the month fell due and access is paused or in grace
  await assert.rejects(() => credit.creditMonthlyPayment({ orderId: order.id, reference: "R-1", receivedDate: daysAgo(1), amountMinor: 350000 }, "admin:test"), /agreed monthly amount/);
  await assert.rejects(() => credit.creditMonthlyPayment({ orderId: order.id, reference: "R-1", receivedDate: daysAgo(-3) }, "admin:test"), /future/);
  assert.equal(order.paidCount, 1);
  assert.equal(eventsOf(order.id).length, 1);
  // An overdue (UNPAID) month is credited and restores access.
  await credit.creditMonthlyPayment({ orderId: order.id, reference: "R-1", receivedDate: daysAgo(1) }, "admin:test");
  assert.equal(order.paidCount, 2);
  assert.equal(order.paymentState, "PAID");
});

test("paid count stays within 12", async () => {
  const order = await addStudent();
  order.paidCount = 12;
  assert.match((await credit.previewMonthlyCredit(order.id)).blocker ?? "", /All 12 monthly payments/);
  await assert.rejects(() => credit.creditMonthlyPayment({ orderId: order.id, reference: "R-12", receivedDate: daysAgo(1) }, "admin:test"), /All 12/);
  assert.equal(eventsOf(order.id).length, 1);
});
