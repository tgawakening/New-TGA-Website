/** In-memory only: no database, payment provider, or email calls. */
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
import { sumSirahLedger, type SirahLedgerLine } from "../lib/sirah/payment-totals";
installFakePrisma();
let service: typeof import("../services/sirah-admin-paid-registration.service");
let confirmation: typeof import("../services/sirah-confirmation.service");
before(async () => { service = await import("../services/sirah-admin-paid-registration.service"); confirmation = await import("../services/sirah-confirmation.service"); });
beforeEach(() => tables.clear());
const input = (method: "BANK_TRANSFER" | "JAZZCASH" | "EASYPAISA" | "STRIPE" | "CASH" | "OTHER" = "BANK_TRANSFER") => ({ fullName: "Test Student", email: "student@example.test", phone: "03001234567", country: "PK", cohort: "beyond-chronology-2026", plan: "ANNUAL" as const, amount: "12000", method, paymentDate: "2026-01-20", note: "Verified by staff", scope: randomUUID() });
test("the request schema accepts valid details and rejects invalid dates and methods", () => {
  assert.equal(service.adminPaidRegistrationSchema.safeParse(input()).success, true);
  assert.equal(service.adminPaidRegistrationSchema.safeParse({ ...input(), paymentDate: "2026-02-30" }).success, false);
  assert.equal(service.adminPaidRegistrationSchema.safeParse({ ...input(), method: "UNKNOWN" }).success, false);
});
test("paid registration creates active course access and one matching payment in both ledgers", async () => {
  const result = await service.createAdminPaidRegistration(input(), "admin:test");
  const order = table("sirahOrder")[0];
  assert.equal(order.id, result.id);
  assert.equal(order.paymentState, "PAID");
  assert.equal(order.enrolmentState, "ACTIVE");
  assert.equal(order.paidCount, 1);
  assert.equal(order.amountMinor, 1200000);
  assert.equal(order.ledgerFeeMinor, 1200000);
  assert.equal(order.pricingVersion, "admin-paid-registration-v1");
  assert.equal(table("sirahLedgerPayment").length, 1);
  assert.equal(table("sirahLedgerPayment")[0].amountMinor, 1200000);
  assert.equal(table("sirahLedgerPayment")[0].method, "BANK_TRANSFER");
  assert.equal((table("sirahLedgerPayment")[0].receivedAt as Date).toISOString().slice(0, 10), "2026-01-20");
  assert.equal(table("sirahPaymentEvent").length, 1);
  assert.equal(table("sirahPaymentEvent")[0].amountMinor, 1200000);
  assert.equal((table("sirahPaymentEvent")[0].createdAt as Date).toISOString().slice(0, 10), "2026-01-20");
  assert.equal(table("registration").length, 1);
  assert.equal(table("sirahNotification").length, 0);
  assert.equal(confirmation.canAccessSirah(order as Parameters<typeof confirmation.canAccessSirah>[0]), true);
});
test("duplicate email and cohort is refused without a second order or payment", async () => {
  await service.createAdminPaidRegistration(input(), "admin:test");
  await assert.rejects(() => service.createAdminPaidRegistration(input(), "admin:test"), service.ExistingSirahRegistration);
  assert.equal(table("sirahOrder").length, 1);
  assert.equal(table("sirahLedgerPayment").length, 1);
  assert.equal(table("sirahPaymentEvent").length, 1);
});
test("cash is not mislabelled as a bank or card payment and still grants access", async () => {
  await service.createAdminPaidRegistration(input("CASH"), "admin:test");
  const order = table("sirahOrder")[0];
  assert.equal(order.method, "CASH");
  assert.equal(table("sirahLedgerPayment")[0].method, "CASH");
  assert.equal(table("sirahPaymentEvent")[0].provider, "CASH");
  const totals = sumSirahLedger(table("sirahPaymentEvent") as SirahLedgerLine[], ["FIRST", "RENEWAL"]);
  assert.equal(totals.students, 1);
  assert.equal(totals.currencies[0].receivedMinor, 1200000);
  assert.equal(confirmation.canAccessSirah(order as Parameters<typeof confirmation.canAccessSirah>[0]), true);
  assert.equal(table("registration").length, 0);
});
test("an existing account is reused without changing its password or profile", async () => {
  const existing = { id: "existing-user", fullName: "Existing name", email: "student@example.test", status: "ACTIVE", passwordHash: "existing-hash", phoneCountryCode: "+44", phoneNumber: "123456789" };
  table("user").push(existing);
  const result = await service.createAdminPaidRegistration(input(), "reviewer:test");
  assert.equal(result.newAccount, false);
  assert.equal(table("user").length, 1);
  assert.equal(existing.passwordHash, "existing-hash");
  assert.equal(existing.fullName, "Existing name");
  assert.equal(table("sirahOrder")[0].userId, existing.id);
});
test("each supported payment method records its real provider and active course access", async () => {
  // Paid recently: a manual student's cycle starts on the payment date, so an
  // old payment date would (correctly) have run out by now.
  const paymentDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "STRIPE", "CASH", "OTHER"] as const) {
    tables.clear();
    await service.createAdminPaidRegistration({ ...input(method), plan: "MONTHLY", paymentDate }, "reviewer:test");
    assert.equal(table("sirahOrder")[0].method, method);
    assert.equal(table("sirahLedgerPayment")[0].method, method);
    assert.equal(table("sirahPaymentEvent")[0].provider, method);
    assert.equal(table("sirahOrder")[0].ledgerFeeMinor, null);
    assert.equal(table("sirahPaymentPlan").length, 1);
    assert.equal(table("sirahPaymentPlan")[0].monthlyMinor, 1200000);
    assert.equal(table("sirahPaymentPlan")[0].billingDay, 7, "the cohort day, not the sign-up day");
    assert.equal((table("sirahPaymentPlan")[0].firstDueAt as Date).toISOString().slice(0, 10), `${paymentDate.slice(0, 7)}-07`);
    assert.equal(table("sirahLedgerPayment")[0].periodId, table("sirahPaymentPeriod")[0].id);
    assert.equal(confirmation.canAccessSirah(table("sirahOrder")[0] as Parameters<typeof confirmation.canAccessSirah>[0]), true);
  }
});

const monthlyTerms = { version: "TEST-MONTHLY-TERMS", commitment: "c", cancellation: "c", refund: "r", access: "a", tax: "t", cancellationTiming: "IMMEDIATE", failedPaymentAccess: "KEEP", refundAccess: "REVOKE", refundBilling: "CANCEL" };
test("a first EasyPaisa monthly payment joins the cohort cycle and sets its access end, like bank transfer and JazzCash", async (t) => {
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
  t.after(() => { delete process.env.SIRAH_MONTHLY_TERMS_JSON; });
  const paymentDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"] as const) {
    tables.clear();
    await service.createAdminPaidRegistration({ ...input(method), plan: "MONTHLY", amount: "2250", paymentDate }, "reviewer:test");
    const order = table("sirahOrder")[0] as Parameters<typeof confirmation.canAccessSirah>[0] & { amountMinor: number; terms: unknown; nextBillingAt: Date | null };
    assert.equal(table("sirahPaymentPlan").length, 0, `${method}: a flat agreed amount has no plan`);
    assert.equal(order.amountMinor, 225000);
    assert.ok(order.terms, `${method}: terms locked`);
    assert.equal(order.cycleBillingDay, 7, method);
    assert.equal(order.cycleGraceDay, 15, method);
    assert.ok(order.cycleFirstDueAt && order.nextBillingAt && order.accessEndsAt, method);
    assert.equal(order.nextBillingAt!.toISOString(), order.cycleFirstDueAt!.toISOString(), `${method}: next due is the first cycle date`);
    // Access runs through the grace day after the first due date, then stops.
    const end = order.accessEndsAt!;
    assert.ok(end.getTime() > order.nextBillingAt!.getTime());
    assert.equal(confirmation.canAccessSirah(order), true, method);
    assert.equal(confirmation.canAccessSirah(order, new Date(end.getTime() - 1)), true, `${method}: last moment of grace`);
    assert.equal(confirmation.canAccessSirah(order, end), false, `${method}: after the grace day`);
  }
});

test("an EasyPaisa monthly order from before the fix (no cycle, no access end) no longer runs to the programme end", () => {
  const programmeStart = new Date("2026-10-01T07:00:00Z");
  const order = { plan: "MONTHLY" as const, method: "EASYPAISA", paidCount: 1, enrolmentState: "ACTIVE" as const, programmeStart, programmeEnd: new Date("2027-10-01T07:00:00Z"),
    accessEndsAt: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null, pricingVersion: "admin-paid-registration-v1" };
  assert.equal(confirmation.canAccessSirah(order, new Date("2026-10-20T00:00:00Z")), true, "inside the paid month");
  assert.equal(confirmation.canAccessSirah(order, new Date("2026-12-20T00:00:00Z")), false, "one payment is one month, not the programme");
});
