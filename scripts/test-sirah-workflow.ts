import "./assert-local-db"; // must stay first: refuses non-local DATABASE_URL before prisma loads
import { withManualDiscountTerms } from "../lib/sirah/discount-terms";
import { discountCodeHash, manualDiscountEligible } from "../lib/sirah/manual-discount";
import { POST as personalPricing } from "../app/api/pricing/route";
import { sirahAdminActionSchema } from "../lib/sirah/validation";
import { sirahPaymentRegistrationSchema, sirahReceiptEvidenceSchema } from "../lib/sirah/registration-payment";
import { calculateSirahAnnualRefund, calculateSirahAnnualUnusedMonths } from "../lib/sirah/annual-refund";
import { quoteSirahAnnualRefund, requestSirahAnnualRefund } from "../services/sirah-refunds.service";
import { maintainSirahOrders } from "../services/sirah-maintenance.service";
import { publicSirahCohort, updateSirahCohort } from "../services/sirah-cohort.service";
import { courseStartRefundThrough, pakistanCalendarDate } from "../lib/sirah/cohort-dates";
import { readFileSync } from "node:fs";
import { DEFAULT_SIRAH_CYCLE, addCycles, afterCyclePayment, dueInMonthOf, firstRenewalAfterPayment, graceEndFor, startCycle } from "../lib/sirah/billing-cycle";
import { currentCycle, EARLY_PAY_WINDOW_DAYS, shownDueDate } from "../lib/sirah/current-cycle";
import { sirahOrderReceivedMoney } from "../lib/sirah/course-revenue";
import { ledgerCatchUpEventId, STANDARD_PLAN_RETIRED_ACTION } from "../lib/sirah/standard-plan-migration";
import { createAdminPaidRegistration } from "../services/sirah-admin-paid-registration.service";
import { migrateStandardMonthlyPlans, restoreStandardPlan } from "../services/sirah-standard-plan-migration.service";
import { freezePeriods, savePaymentPlan } from "../services/sirah-payment-plan.service";
import { planMonthToPay } from "../services/sirah-plan-receipt.service";
import { readFlatAgreedFacts } from "../services/sirah-bespoke-signals.service";
import { PLAN_ACTIVATION_ACTION } from "../lib/sirah/plan-activation";
import { planCycleMove } from "../lib/sirah/billing-cycle-move";
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { handleSirahStripeWebhook as handleStripeWebhook } from "../services/sirah-stripe-webhook.service";
import { handleSirahPaypalWebhook, handleSirahStripeEvent } from "../services/sirah-webhooks.service";
import { createSirahAdminCustomLink } from "../services/sirah-admin-custom-link.service";
import { ADMIN_CUSTOM_PRICING_VERSION, sirahAdminCustomLinkSchema } from "../lib/sirah/admin-custom";
import { resolveSirahResumeToken, resumeHash } from "../lib/sirah/resume";
import { sirahOriginAllowed } from "../lib/sirah/origin";
import { prisma } from "../lib/prisma";
import { resetSirahTables } from "./fixtures/sirah-db-reset";
import { getAdminDashboardSnapshot, getAdminNotifications } from "../services/admin.service";
import {
  catalogue,
  priceFor,
  decimalToMinor,
  minorToDecimal,
  SIRAH_BATCH,
  SIRAH_SLUG,
} from "../lib/sirah/catalog";
import { normalizeSirahPhone } from "../lib/sirah/phone";
import { resetRateLimitsForTests } from "../lib/rate-limit";
import { getGroupInvitation, methodAvailable, termsFor, type SirahTerms } from "../lib/sirah/config";
import {
  sirahRegistrationSchema,
  sirahRepriceSchema,
} from "../lib/sirah/validation";
import {
  registerSirah,
  publicSirahOrder,
  repriceSirah,
  SirahError,
  jsonValue,
} from "../services/sirah-registration.service";
import { Prisma } from "@prisma/client";
import {
  submitSirahEvidence,
  readSirahReceipt,
  validateSirahReceipt,
} from "../services/sirah-receipts.service";
import {
  holdSirahRefund,
  recordSirahRefund,
  actOnSirahOrder,
  listSirahAdmin,
  cancelSirahProvider,
} from "../services/sirah-admin.service";
import {
  confirmSirahPayment,
  canAccessSirah,
  serializable,
  addMonthsClamped,
} from "../services/sirah-confirmation.service";
import {
  startSirahCheckout,
  verifySirahStripeSession,
  verifySirahStripeInvoice,
  verifySirahPaypal,
  markSirahProviderFailure,
  resumeSirahPaypalRenewals,
} from "../services/sirah-online.service";
import {
  dispatchSirahNotifications,
  queuePendingInvitations,
  queueSirahNotice,
} from "../services/sirah-notifications.service";
const db = new URL(process.env.DATABASE_URL || "mysql://invalid");
assert.equal(
  db.hostname,
  "127.0.0.1",
  "Tests are restricted to an isolated local MySQL database.",
);
assert.equal(db.pathname, "/sirah_test");
const originalFetch = global.fetch;
const paypalSignatureHeaders = {
  "paypal-auth-algo": "SHA256withRSA",
  "paypal-cert-url": "https://api.paypal.com/v1/notifications/certs/SYNTHETIC",
  "paypal-transmission-id": "synthetic-transmission",
  "paypal-transmission-sig": "synthetic-signature",
  "paypal-transmission-time": "2026-11-07T00:00:00Z",
};
const approvedTestTerms: SirahTerms = {
  version: "TEST-ONLY-TERMS-v1",
  commitment: "Synthetic test terms; not production policy",
  cancellation: "Synthetic test policy",
  refund: "Synthetic test refund policy",
  access: "Synthetic test access policy",
  tax: "Synthetic test tax treatment",
  cancellationTiming: "IMMEDIATE",
  failedPaymentAccess: "KEEP",
  refundAccess: "REVOKE",
  refundBilling: "CANCEL",
};
function enableManual() {
  process.env.SIRAH_MANUAL_ACCOUNTS_VERIFIED = "true";
  for (const method of ["BANK_TRANSFER", "JAZZCASH"])
    for (const plan of ["ANNUAL", "MONTHLY"])
      process.env[`SIRAH_${method}_${plan}_VERIFIED_ROUTES`] = "PK:PKR";
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(approvedTestTerms);
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify(approvedTestTerms);
}
function payload(countryCode = "PK", plan: "MONTHLY" | "ANNUAL" = "MONTHLY") {
  return {
    fullName: "Synthetic Test Student",
    email: `sirah-${randomUUID()}@example.test`,
    password: "synthetic-test-only-password",
    confirmPassword: "synthetic-test-only-password",
    phoneCountry: "PK",
    callingCode: "+92",
    phone: "0300 1234567",
    countryCode,
    plan,
    requestKey: randomUUID(),
  };
}
async function create(country = "PK", plan: "MONTHLY" | "ANNUAL" = "MONTHLY") {
  const input = payload(country, plan);
  const value = await registerSirah(input);
  return { ...value, input };
}
/** The receiving account, as staff save it in the admin (synthetic). */
async function saveAccount() {
  const row = { bankName: "Synthetic Bank", accountTitle: "Synthetic Title", accountNumber: "SYNTHETIC-1", iban: "", noticeText: "Synthetic notice", updatedBy: "admin:test" };
  await prisma.sirahManualPaymentSettings.upsert({ where: { id: "current" }, create: { id: "current", ...row }, update: row });
}
async function manualOrder() {
  enableManual();
  const result = await create();
  const order = await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "PK",
    "MONTHLY",
    "BANK_TRANSFER",
  );
  return { ...result, order };
}
async function evidence(
  order: Awaited<ReturnType<typeof publicSirahOrder>>,
  userId: string,
  route: "UPLOAD" | "WHATSAPP" = "UPLOAD",
) {
  const data = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "#fff" },
  })
    .png()
    .toBuffer();
  await submitSirahEvidence(
    order.id,
    userId,
    {
      revision: order.revision,
      method: order.method as "BANK_TRANSFER" | "JAZZCASH",
      route,
      payerName: "Synthetic Payer",
      transactionReference: "student-provided-unverified",
    },
    route === "UPLOAD" ? { data, name: "receipt.png" } : null,
    String(order.terms?.version || approvedTestTerms.version),
  );
  return publicSirahOrder(order.id, userId);
}
async function approve(
  order: Awaited<ReturnType<typeof publicSirahOrder>>,
  reference = "test-transfer-1",
  actor = "admin:test-a",
) {
  return actOnSirahOrder(
    {
      orderId: order.id,
      revision: order.revision,
      action: "APPROVE",
      verifiedAmount: minorToDecimal(order.amountMinor, order.currency),
      currency: order.currency,
      transactionReference: reference,
      verifiedTransfer: true,
    },
    actor,
  );
}
beforeEach(async () => {
  global.fetch = originalFetch;
  // The rate limiter is in-process state; never let one test spend another's allowance.
  resetRateLimitsForTests();
  for (const key of Object.keys(process.env))
    if (
      key.startsWith("SIRAH_") ||
      ["RESEND_API_KEY", "EMAIL_FROM", "ADMIN_NOTIFICATION_EMAIL"].includes(key)
    )
      delete process.env[key];
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.test";
  await resetSirahTables(prisma);
  await saveAccount();
});
after(async () => {
  global.fetch = originalFetch;
  // Leave nothing behind for the suites that run after this one.
  await resetSirahTables(prisma);
  await prisma.$disconnect();
});
test("phone countries and shared calling prefixes are validated with E.164 normalization", () => {
  assert.equal(
    normalizeSirahPhone("PK", "+92", "0300 1234567").phoneE164,
    "+923001234567",
  );
  assert.equal(
    normalizeSirahPhone("PK", "+92", "+92 (300) 123-4567").phoneNumber,
    "3001234567",
  );
  assert.throws(() => normalizeSirahPhone("AL", "+355", "+923001234567"));
  assert.throws(() => normalizeSirahPhone("PK", "+355", "03001234567"));
  assert.throws(() => normalizeSirahPhone("PK", "+92", "123"));
  assert.equal(
    normalizeSirahPhone("US", "+1", "202-555-0123").phoneCountry,
    "US",
  );
  assert.equal(
    normalizeSirahPhone("CA", "+1", "416-555-0123").phoneCountry,
    "CA",
  );
  assert.throws(() => normalizeSirahPhone("CA", "+1", "2025550123"));
});
test("the authoritative guide covers all markets, exact decimal precision and explicit GBP fallbacks", () => {
  assert.equal(catalogue.length, 19);
  for (const row of catalogue) {
    for (const plan of ["MONTHLY", "ANNUAL"] as const) {
      const quote = priceFor(row[0], plan, "STRIPE");
      assert.equal(
        quote.amountMinor,
        decimalToMinor(plan === "ANNUAL" ? row[5] : row[3], row[2]),
      );
    }
  }
  assert.equal(priceFor("PK", "MONTHLY", "BANK_TRANSFER").amountMinor, 350000);
  assert.equal(priceFor("PK", "ANNUAL", "BANK_TRANSFER").amountMinor, 3240000);
  assert.equal(priceFor("BH", "MONTHLY", "STRIPE").amountMinor, 8500);
  assert.equal(priceFor("KW", "ANNUAL", "STRIPE").amountMinor, 75600);
  assert.equal(priceFor("AE", "MONTHLY", null).currency, "GBP");
  assert.equal(priceFor("AE", "ANNUAL", null).amountMinor, 32389);
  assert.equal(priceFor("DE", "MONTHLY", null).currency, "EUR");
  assert.equal(priceFor("GB", "MONTHLY", null).currency, "GBP");
  assert.equal(priceFor("BG", "MONTHLY", null).currency, "EUR");
  assert.equal(priceFor("TR", "MONTHLY", null).currency, "GBP");
  assert.throws(() => decimalToMinor("8.5001", "BHD"));
  assert.equal(minorToDecimal(91800, "BHD"), "91.800");
});
test("unapproved routes remain inactive and browser prices/statuses are rejected", () => {
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "MONTHLY"), false);
  assert.equal(methodAvailable("STRIPE", "PK", "PKR", "MONTHLY"), false);
  assert.equal(
    sirahRegistrationSchema.safeParse({
      ...payload(),
      amount: 1,
      paymentStatus: "PAID",
    }).success,
    false,
  );
  assert.equal(
    sirahRepriceSchema.safeParse({
      revision: 0,
      countryCode: "PK",
      plan: "MONTHLY",
      method: "STRIPE",
      amount: 1,
    }).success,
    false,
  );
  enableManual();
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "MONTHLY"), true);
  assert.equal(methodAvailable("BANK_TRANSFER", "IN", "INR", "MONTHLY"), false);
  assert.equal(methodAvailable("PAYPAL", "BH", "BHD", "ANNUAL"), false);
});
test("registration records unpaid interest, reuses signed-in accounts and never stores a password in notifications", async () => {
  const result = await create();
  const order = await publicSirahOrder(result.orderId, result.userId);
  assert.equal(order.paymentState, "UNPAID");
  assert.equal(order.enrolmentState, "PENDING");
  assert.equal(order.phoneE164, "+923001234567");
  assert.equal(order.methods.length, 0);
  assert.equal(await prisma.payment.count(), 0);
  const same = await registerSirah(result.input, result.userId);
  assert.equal(same.orderId, result.orderId);
  assert.equal(await prisma.user.count(), 1);
  await assert.rejects(
    () => registerSirah({ ...result.input, requestKey: randomUUID() }),
    /sign in/,
  );
  const notice = JSON.stringify(await prisma.sirahNotification.findMany());
  assert.equal(notice.includes(result.input.password), false);
  assert.equal(notice.includes('"password"'), false);
  await assert.rejects(
    () => repriceSirah(order.id, result.userId, 0, "PK", "MONTHLY", "STRIPE"),
    /not approved/,
  );
});
test("country, plan and method changes recalculate server amounts without changing previous receipts", async () => {
  enableManual();
  const result = await create("GB");
  const india = await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "IN",
    "ANNUAL",
    null,
  );
  assert.equal(india.amountMinor, 1620000);
  assert.equal(india.currency, "INR");
  const pakistan = await repriceSirah(
    result.orderId,
    result.userId,
    india.revision,
    "PK",
    "MONTHLY",
    "BANK_TRANSFER",
  );
  assert.equal(pakistan.amountMinor, 350000);
  assert.equal(pakistan.totalMinor, 4200000);
  await assert.rejects(
    () => repriceSirah(result.orderId, result.userId, 0, "US", "ANNUAL", null),
    /changed/,
  );
});
test("manual upload is awaiting review; two admins cannot confirm the same submission twice", async () => {
  const { order, userId } = await manualOrder();
  const submitted = await evidence(order, userId);
  assert.equal(submitted.paymentState, "AWAITING_REVIEW");
  assert.equal(submitted.enrolmentState, "PENDING");
  assert.equal(submitted.receipts.length, 1);
  assert.equal(
    JSON.stringify(submitted).includes("SyntheticSuppliedTestInvite"),
    false,
  );
  const results = await Promise.allSettled([
    approve(submitted, "transfer-A", "admin:A"),
    approve(submitted, "transfer-B", "admin:B"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(paid.paidCount, 1);
  assert.equal(paid.paymentState, "PAID");
  assert.equal(paid.enrolmentState, "ACTIVE");
  assert.equal(paid.invitationState, "PENDING");
  assert.equal(canAccessSirah(paid), true);
  assert.equal(
    await prisma.sirahPaymentEvent.count({ where: { kind: "FIRST" } }),
    1,
  );
  assert.equal(
    await prisma.sirahNotification.count({
      where: {
        orderId: order.id,
        kind: "CONFIRMED",
        toEmail: { contains: "sirah-" },
      },
    }),
    1,
  );
  // WhatsApp group invitations are retired: no follow-up notice is queued.
  assert.equal(
    await prisma.sirahNotification.count({
      where: { orderId: order.id, kind: "INVITATION_PENDING" },
    }),
    0,
  );
});
test("the admin bell reports Sīrah enrolment and completed admin actions once per event", async () => {
  const { order, userId } = await manualOrder();
  const href = `/admin/sirah?order=${order.reference}`;
  const updates = async () => (await getAdminNotifications()).filter((entry) => entry.href === href);
  assert.deepEqual((await updates()).map((entry) => entry.title), ["New Sīrah registration"]);

  const submitted = await evidence(order, userId);
  await approve(submitted, "verified-bell-payment", "admin:test");
  const paid = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.ok(await prisma.sirahNotification.count({ where: { orderId: order.id, kind: "CONFIRMED" } }) >= 2);
  assert.equal((await updates()).filter((entry) => entry.title === "New Sīrah enrolment").length, 1);

  await assert.rejects(
    () => actOnSirahOrder({ orderId: order.id, revision: submitted.revision, action: "CANCEL", note: "Stale action" }, "admin:test"),
    /changed/,
  );
  assert.equal((await updates()).some((entry) => entry.title === "Sīrah cancellation recorded"), false);
  await actOnSirahOrder({ orderId: order.id, revision: paid.revision, action: "COMPLETE" }, "admin:test");
  await actOnSirahOrder({ orderId: order.id, revision: paid.revision + 1, action: "CANCEL", note: "Verified synthetic cancellation" }, "admin:test");

  const final = await updates();
  assert.equal(new Set(final.map((entry) => entry.id)).size, 6);
  assert.deepEqual(final.map((entry) => entry.title).sort(), [
    "New Sīrah enrolment",
    "New Sīrah registration",
    "Sīrah cancellation recorded",
    "Sīrah course marked complete",
    "Sīrah payment verified",
    "Sīrah payment evidence submitted",
  ].sort());
});

test("provider-verified payments appear in the Sīrah bell without duplicating legacy orders or students", async () => {
  const result = await create();
  const order = await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: { method: "STRIPE" },
  });
  const payment = {
    orderId: order.id,
    eventId: "stripe:payment:pi_sirah_admin_bell",
    provider: "STRIPE" as const,
    amountMinor: order.amountMinor,
    currency: order.currency,
    actor: "provider:stripe",
  };
  await confirmSirahPayment(payment);
  await confirmSirahPayment(payment);
  const feed = await getAdminNotifications();
  const href = `/admin/sirah?order=${order.reference}`;
  assert.deepEqual(feed.filter((entry) => entry.href === href).map((entry) => entry.title).sort(), [
    "New Sīrah enrolment",
    "New Sīrah registration",
    "Sīrah payment verified",
  ].sort());
  const dashboard = await getAdminDashboardSnapshot();
  assert.ok(!dashboard.students.some((entry) => entry.id === result.userId));
  assert.ok(!dashboard.registrations.some((entry) => entry.paymentReference === order.reference));
  const listing = await listSirahAdmin(new URLSearchParams({ q: order.reference }));
  assert.equal(listing.rows[0]?.id, order.id);
});

test("WhatsApp evidence, rejection and replacement retain the receipt audit trail and ownership checks", async () => {
  const { order, userId } = await manualOrder();
  let submitted = await evidence(order, userId, "WHATSAPP");
  assert.equal(submitted.receipts.length, 0);
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: submitted.revision,
      action: "REJECT",
      note: "Transaction not yet found",
    },
    "admin:test",
  );
  let current = await publicSirahOrder(order.id, userId);
  assert.equal(current.paymentState, "REJECTED");
  submitted = await evidence(current, userId);
  const firstReceipt = submitted.receipts[0];
  assert.equal(
    (await readSirahReceipt(firstReceipt.id, userId, false)).mime,
    "image/png",
  );
  await assert.rejects(
    () => readSirahReceipt(firstReceipt.id, "another-student", false),
    /not found/,
  );
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: submitted.revision,
      action: "REJECT",
      note: "Need a clearer receipt",
    },
    "admin:test",
  );
  current = await publicSirahOrder(order.id, userId);
  submitted = await evidence(current, userId);
  assert.equal(submitted.receipts.length, 2);
  assert.equal(
    await prisma.sirahReceipt.count({ where: { orderId: order.id } }),
    2,
  );
});
test("receipt uploads validate real content, reject invalid/oversized evidence, and accept a parsed PDF", async () => {
  await assert.rejects(
    () =>
      validateSirahReceipt(
        Buffer.from("<html>not a receipt</html>"),
        "receipt.png",
      ),
    /contents/,
  );
  await assert.rejects(
    () =>
      validateSirahReceipt(new Uint8Array(5 * 1024 * 1024 + 1), "large.pdf"),
    /4 MB/,
  );
  const pdf = await PDFDocument.create();
  pdf.addPage();
  assert.equal(
    (await validateSirahReceipt(await pdf.save(), "receipt.pdf")).mime,
    "application/pdf",
  );
  await assert.rejects(
    () => validateSirahReceipt(Buffer.from("%PDF-1.7\nbroken"), "receipt.pdf"),
    /damaged/,
  );
});
test("permission-restricted PDF receipts are accepted; password-locked PDFs are rejected", async () => {
  // Fixtures made with pypdf: "permissions" files have only an owner password
  // (they open with an empty password, like bank e-receipts that block
  // printing/copying); "password" files need a user password to open.
  const fixture = (name: string) =>
    new Uint8Array(readFileSync(`scripts/fixtures/receipts/${name}.pdf`));
  for (const scheme of ["rc4-128", "aes-256"]) {
    assert.equal(
      (await validateSirahReceipt(fixture(`${scheme}-permissions`), "receipt.pdf")).mime,
      "application/pdf",
    );
    await assert.rejects(
      () => validateSirahReceipt(fixture(`${scheme}-password`), "receipt.pdf"),
      /needs a password/,
    );
  }
});
async function stripeOrder(plan: "ANNUAL" | "MONTHLY") {
  process.env.SIRAH_STRIPE_SECRET_KEY = "sk_test_synthetic";
  process.env.SIRAH_STRIPE_WEBHOOK_SECRET = "whsec_synthetic";
  process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct_synthetic";
  process.env.SIRAH_STRIPE_ANNUAL_CURRENCIES = "GBP";
  process.env.SIRAH_STRIPE_MONTHLY_CURRENCIES = "GBP";
  enableManual();
  const result = await create("GB", plan);
  await repriceSirah(result.orderId, result.userId, 0, "GB", plan, "STRIPE");
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      checkoutToken: "test-checkout",
      providerOrderId: "cs_synthetic",
      paymentState: "PROCESSING",
    },
  });
  return result;
}
function fakeStripe(
  order: { id: string; amountMinor: number; currency: string; plan: string },
  status = "paid",
  trialEnd: number | null = null,
) {
  const start = Math.floor(Date.now() / 1000);
  let cancellation: number | null = null;
  const fake = {
    accounts: { retrieve: async () => ({ id: "acct_synthetic" }) },
    checkout: {
      sessions: {
        retrieve: async () => ({
          id: "cs_synthetic",
          client_reference_id: order.id,
          metadata: { sirahOrderId: order.id, checkoutToken: "test-checkout" },
          payment_status: status,
          status: "complete",
          currency: order.currency.toLowerCase(),
          amount_total: order.amountMinor,
          mode: order.plan === "ANNUAL" ? "payment" : "subscription",
          payment_intent: "pi_synthetic",
          subscription: order.plan === "ANNUAL" ? null : "sub_synthetic",
          invoice: order.plan === "ANNUAL" ? null : "in_first",
        }),
      },
    },
    subscriptions: {
      retrieve: async () => ({
        id: "sub_synthetic",
        metadata: { sirahOrderId: order.id, checkoutToken: "test-checkout" },
        start_date: start,
        trial_end: trialEnd,
        customer: "cus_synthetic",
      }),
      update: async (_id: string, data: { cancel_at: number }) => {
        cancellation = data.cancel_at;
        return {};
      },
    },
    invoices: {
      retrieve: async (id: string) => ({
        id,
        status: "paid",
        amount_paid: order.amountMinor,
        currency: order.currency.toLowerCase(),
        parent: { subscription_details: { subscription: "sub_synthetic" } },
      }),
    },
  };
  return {
    client: fake as unknown as Stripe,
    cancellation: () => cancellation,
    start,
  };
}
test("Stripe requires merchant, ownership, paid status and exact settlement; annual payments never subscribe", async () => {
  const result = await stripeOrder("ANNUAL");
  const order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: result.orderId },
  });
  const pending = fakeStripe(order, "unpaid");
  assert.equal(
    (await verifySirahStripeSession(order.id, "cs_synthetic", pending.client))
      .state,
    "PROCESSING",
  );
  assert.equal(
    (await publicSirahOrder(order.id, result.userId)).paymentState,
    "PROCESSING",
  );
  const bad = fakeStripe({ ...order, amountMinor: 1 });
  await assert.rejects(
    () => verifySirahStripeSession(order.id, "cs_synthetic", bad.client),
    /amount or currency/,
  );
  const good = fakeStripe(order);
  await verifySirahStripeSession(order.id, "cs_synthetic", good.client);
  await verifySirahStripeSession(order.id, "cs_synthetic", good.client);
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(paid.paidCount, 1);
  assert.equal(paid.providerSubscriptionId, null);
  assert.equal(good.cancellation(), null);
  assert.equal(
    await prisma.sirahPaymentEvent.count({ where: { kind: "FIRST" } }),
    1,
  );
});
test("monthly Stripe settlement is idempotent, schedules a 12-month end and rejects a thirteenth payment", async () => {
  const result = await stripeOrder("MONTHLY");
  const order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: result.orderId },
  });
  const fake = fakeStripe(order);
  await verifySirahStripeSession(order.id, "cs_synthetic", fake.client);
  assert.equal(
    fake.cancellation(),
    Math.floor(
      addMonthsClamped(new Date(fake.start * 1000), 12).getTime() / 1000,
    ),
  );
  await verifySirahStripeInvoice(order.id, "in_first", fake.client);
  for (let i = 2; i <= 12; i++)
    await verifySirahStripeInvoice(order.id, `in_${i}`, fake.client);
  await assert.rejects(
    () => verifySirahStripeInvoice(order.id, "in_13", fake.client),
    /payment limit/,
  );
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(paid.paidCount, 12);
  assert.equal(paid.nextBillingAt, null);
});
test("a monthly Stripe order on the cohort cycle ends its subscription on the cycle's programme end", async () => {
  const result = await stripeOrder("MONTHLY");
  const cycle = startCycle(new Date(), DEFAULT_SIRAH_CYCLE);
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      cycleBillingDay: cycle.cycleBillingDay,
      cycleGraceDay: cycle.cycleGraceDay,
      cycleFirstDueAt: cycle.cycleFirstDueAt,
    },
  });
  const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: result.orderId } });
  const fake = fakeStripe(order, "paid", Math.floor(cycle.cycleFirstDueAt.getTime() / 1000));
  await verifySirahStripeSession(order.id, "cs_synthetic", fake.client);
  assert.equal(fake.cancellation(), Math.floor(cycle.programmeEnd.getTime() / 1000));
  const paid = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(paid.programmeEnd?.getTime(), cycle.programmeEnd.getTime());
  assert.equal(paid.cycleFirstDueAt?.getTime(), cycle.cycleFirstDueAt.getTime());
  assert.equal(paid.nextBillingAt?.getTime(), cycle.cycleFirstDueAt.getTime());
});
test("a month paid by transfer while a card subscription is active is not charged to the card: recorded at once, moved once by the sweep", async () => {
  const saved = await manualOrder();
  await approve(await evidence(saved.order, saved.userId), "first-month");
  const before = await prisma.sirahOrder.update({ where: { id: saved.orderId }, data: { providerSubscriptionId: "sub_guard", paymentState: "UNPAID", revision: { increment: 1 } } });
  // The second month's charge is the card's next one.
  const next = before.nextBillingAt!;
  const sub = { id: "sub_guard", status: "active", cancel_at: null, cancel_at_period_end: false, trial_end: null as number | null, metadata: { sirahOrderId: saved.orderId } as Record<string, string>, latest_invoice: null, items: { data: [{ current_period_end: next.getTime() / 1000 }] } };
  let moves = 0;
  const stripe = {
    accounts: { retrieve: async () => ({ id: "acct_synthetic" }) },
    subscriptions: {
      retrieve: async () => structuredClone(sub),
      update: async (_id: string, params: { trial_end: number; metadata: Record<string, string> }) => {
        moves++;
        sub.trial_end = sub.items.data[0].current_period_end = params.trial_end;
        Object.assign(sub.metadata, params.metadata);
        return structuredClone(sub);
      },
    },
  } as unknown as Stripe;
  // No Stripe key here: the approval still counts, and the request stays open.
  await approve(await evidence(await publicSirahOrder(saved.orderId, saved.userId), saved.userId), "second-month");
  const paid = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: saved.orderId } });
  assert.equal(paid.paidCount, 2);
  const audits = (action: string) => prisma.sirahAudit.findMany({ where: { orderId: saved.orderId, action } });
  assert.equal((await audits("STRIPE_DEFERRAL_REQUESTED")).length, 1, "the first month had no subscription");
  assert.equal((await audits("STRIPE_CHARGE_DEFERRED")).length, 0);

  process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct_synthetic";
  await maintainSirahOrders({ stripe });
  await maintainSirahOrders({ stripe });
  assert.equal(moves, 1);
  assert.equal(sub.trial_end, addCycles(next, 1, DEFAULT_SIRAH_CYCLE).getTime() / 1000);
  const [done] = await audits("STRIPE_CHARGE_DEFERRED");
  assert.equal((done.detail as { month: string }).month, new Date(next.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 7));
  const after = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: saved.orderId } });
  assert.deepEqual([after.paidCount, after.paidMinor, after.nextBillingAt], [2, paid.paidMinor, paid.nextBillingAt], "no money and no manual date changed");
});

test("a card that skipped a month keeps the cohort cycle on re-check, and Stripe's zero invoice records nothing", async () => {
  const result = await stripeOrder("MONTHLY");
  const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: result.orderId } });
  const cycle = startCycle(new Date(), DEFAULT_SIRAH_CYCLE);
  await prisma.sirahOrder.update({ where: { id: order.id }, data: { cycleBillingDay: cycle.cycleBillingDay, cycleGraceDay: cycle.cycleGraceDay, cycleFirstDueAt: cycle.cycleFirstDueAt } });
  const skipped = addCycles(cycle.cycleFirstDueAt, 1, DEFAULT_SIRAH_CYCLE);
  const fake = fakeStripe(order, "paid", skipped.getTime() / 1000);
  await verifySirahStripeSession(order.id, "cs_synthetic", fake.client);
  const kept = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.deepEqual(kept.cycleFirstDueAt, cycle.cycleFirstDueAt);
  const invoice = { id: "in_zero", status: "paid", total: 0, amount_paid: 0, currency: "gbp", parent: { subscription_details: { subscription: "sub_synthetic" } } };
  (fake.client as unknown as { invoices: { retrieve: unknown } }).invoices.retrieve = async () => invoice;
  assert.equal(await handleSirahStripeEvent({ id: "evt_zero", type: "invoice.paid", data: { object: invoice } } as unknown as Stripe.Event, fake.client), true);
  assert.equal(await prisma.sirahPaymentEvent.count({ where: { orderId: order.id } }), 1);
});
test("a Stripe subscription that does not bill on the cycle keeps the anniversary schedule", async () => {
  const result = await stripeOrder("MONTHLY");
  const cycle = startCycle(new Date(), DEFAULT_SIRAH_CYCLE);
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      cycleBillingDay: cycle.cycleBillingDay,
      cycleGraceDay: cycle.cycleGraceDay,
      cycleFirstDueAt: cycle.cycleFirstDueAt,
    },
  });
  const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: result.orderId } });
  // No trial on the subscription (e.g. an admin-issued link was paid instead).
  const fake = fakeStripe(order);
  await verifySirahStripeSession(order.id, "cs_synthetic", fake.client);
  assert.equal(
    fake.cancellation(),
    Math.floor(addMonthsClamped(new Date(fake.start * 1000), 12).getTime() / 1000),
  );
  const paid = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(paid.cycleFirstDueAt, null);
  assert.equal(paid.cycleBillingDay, null);
});
test("PayPal annual verification rejects merchant/amount mismatches and records only completed captures", async () => {
  enableManual();
  process.env.PAYPAL_CLIENT_ID = "synthetic";
  process.env.PAYPAL_CLIENT_SECRET = "synthetic";
  process.env.SIRAH_PAYPAL_MERCHANT_ID = "MERCHANT_TEST";
  process.env.SIRAH_PAYPAL_WEBHOOK_ID = "WH_TEST";
  process.env.SIRAH_PAYPAL_ANNUAL_CURRENCIES = "GBP";
  const result = await create("GB", "ANNUAL");
  await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "GB",
    "ANNUAL",
    "PAYPAL",
  );
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      paymentState: "PROCESSING",
      providerOrderId: "PP_TEST",
      checkoutToken: "test-checkout",
    },
  });
  let state = "PENDING",
    merchant = "MERCHANT_TEST",
    value = "323.89";
  global.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/v1/oauth2/token"))
      return Response.json({ access_token: "synthetic" });
    return Response.json({
      id: "PP_TEST",
      status: state === "COMPLETED" ? "COMPLETED" : "APPROVED",
      purchase_units: [
        {
          custom_id: result.orderId,
          payee: { merchant_id: merchant },
          payments: {
            captures: [
              {
                id: "CAPTURE_TEST",
                status: state,
                amount: { currency_code: "GBP", value },
              },
            ],
          },
        },
      ],
    });
  };
  assert.equal(
    (await verifySirahPaypal(result.orderId, "PP_TEST")).state,
    "PROCESSING",
  );
  state = "COMPLETED";
  merchant = "WRONG";
  await assert.rejects(
    () => verifySirahPaypal(result.orderId, "PP_TEST"),
    /merchant or order/,
  );
  merchant = "MERCHANT_TEST";
  value = "1.00";
  await assert.rejects(
    () => verifySirahPaypal(result.orderId, "PP_TEST"),
    /amount or currency/,
  );
  value = "323.89";
  await verifySirahPaypal(result.orderId, "PP_TEST");
  await verifySirahPaypal(result.orderId, "PP_TEST");
  assert.equal(
    (
      await prisma.sirahOrder.findUniqueOrThrow({
        where: { id: result.orderId },
      })
    ).paidCount,
    1,
  );
});
test("a successful PayPal subscription approval without settlement does not grant enrolment", async () => {
  enableManual();
  process.env.PAYPAL_CLIENT_ID = "synthetic";
  process.env.PAYPAL_CLIENT_SECRET = "synthetic";
  process.env.SIRAH_PAYPAL_MERCHANT_ID = "MERCHANT_TEST";
  process.env.SIRAH_PAYPAL_WEBHOOK_ID = "WH_TEST";
  process.env.SIRAH_PAYPAL_PRODUCT_ID = "PROD_TEST";
  process.env.SIRAH_PAYPAL_MONTHLY_CURRENCIES = "GBP";
  process.env.SIRAH_PAYPAL_MONTHLY_PLAN_GBP = "P_TEST";
  const result = await create("GB", "MONTHLY");
  await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "GB",
    "MONTHLY",
    "PAYPAL",
  );
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      paymentState: "PROCESSING",
      providerSubscriptionId: "I_TEST",
      providerPlanId: "P_TEST",
    },
  });
  global.fetch = async (input) =>
    String(input).endsWith("/v1/oauth2/token")
      ? Response.json({ access_token: "synthetic" })
      : String(input).includes("/transactions?")
        ? Response.json({ transactions: [] })
        : Response.json({
            id: "I_TEST",
            status: "ACTIVE",
            custom_id: result.orderId,
            plan_id: "P_TEST",
            start_time: new Date().toISOString(),
          });
  assert.equal(
    (await verifySirahPaypal(result.orderId, "I_TEST")).state,
    "PROCESSING",
  );
  assert.equal(
    (
      await prisma.sirahOrder.findUniqueOrThrow({
        where: { id: result.orderId },
      })
    ).paidCount,
    0,
  );
});
test("WhatsApp group invitations are retired: none is offered, queued or emailed even when a group URL is set", async () => {
  const { order, userId } = await manualOrder();
  const submitted = await evidence(order, userId);
  process.env.SIRAH_SUPPLIED_GROUP_AUDIENCE = "PAKISTAN";
  process.env.SIRAH_SUPPLIED_GROUP_URL =
    "https://chat.whatsapp.com/SyntheticSuppliedTestInvite";
  process.env.SIRAH_INTERNATIONAL_GROUP_URL =
    "https://chat.whatsapp.com/SyntheticPaidInternational";
  await approve(submitted);
  assert.equal(getGroupInvitation("PK"), null);
  assert.equal(getGroupInvitation("GB"), null);
  await queuePendingInvitations();
  await queuePendingInvitations();
  assert.equal(
    await prisma.sirahNotification.count({
      where: { orderId: order.id, kind: { in: ["INVITATION", "INVITATION_PENDING"] } },
    }),
    0,
  );
  const notices = await prisma.sirahNotification.findMany({ where: { orderId: order.id } });
  assert.equal(
    notices.filter((notice) => JSON.stringify(notice.payload).includes("chat.whatsapp.com")).length,
    0,
  );
});
test("failed email delivery is persisted and retried without duplicating successful notices or reversing enrolment", async () => {
  const { order, userId } = await manualOrder();
  const submitted = await evidence(order, userId);
  await approve(submitted);
  process.env.RESEND_API_KEY = "synthetic";
  process.env.EMAIL_FROM = "Test Sender <sender@example.test>";
  let succeed = false;
  const keys: string[] = [];
  global.fetch = async (_input, init) => {
    keys.push(new Headers(init?.headers).get("Idempotency-Key") || "");
    return succeed
      ? Response.json({ id: "synthetic-resend-id" })
      : new Response("synthetic failure", { status: 503 });
  };
  await dispatchSirahNotifications(order.id);
  assert.ok(
    await prisma.sirahNotification.count({
      where: { orderId: order.id, state: "FAILED" },
    }),
  );
  assert.equal(
    (await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }))
      .paymentState,
    "PAID",
  );
  succeed = true;
  await dispatchSirahNotifications(order.id);
  const deferredCalls = keys.length;
  await prisma.sirahNotification.updateMany({ where: { orderId: order.id, state: "FAILED" }, data: { lockedUntil: new Date(0) } });
  await dispatchSirahNotifications(order.id);
  assert.ok(keys.length > deferredCalls);
  const calls = keys.length;
  await dispatchSirahNotifications(order.id);
  assert.equal(keys.length, calls);
  assert.ok(keys.every(Boolean));
});
test("completion never impersonates payment; cancellation, manual refund and historical prices remain distinct", async () => {
  const pending = await create();
  await actOnSirahOrder(
    { orderId: pending.orderId, revision: 0, action: "COMPLETE" },
    "admin:test",
  );
  const finished = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: pending.orderId },
  });
  assert.equal(finished.paymentState, "UNPAID");
  assert.equal(finished.paidCount, 0);
  assert.equal(canAccessSirah(finished), false);
  const { order, userId } = await manualOrder();
  const submitted = await evidence(order, userId);
  await approve(submitted);
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: paid.revision,
      action: "REFUND",
      verifiedAmount: "3500",
      currency: "PKR",
      refundReference: "actual-test-refund",
      note: "Verified synthetic test refund",
    },
    "admin:test",
  );
  const refunded = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(refunded.paymentState, "REFUNDED");
  assert.equal(refunded.enrolmentState, "CANCELLED");
  assert.equal(refunded.paidMinor, 350000);
  const listing = await listSirahAdmin(
    new URLSearchParams({ payment: "REFUNDED" }),
  );
  assert.equal(listing.total, 1);
});

test("historical registrations, enrolments and agreed eight-month prices are never repriced", async () => {
  const result = await create();
  const order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: result.orderId },
  });
  const old = await prisma.registration.create({
    data: {
      userId: result.userId,
      courseId: order.courseId,
      selectedCountryCode: "GB",
      selectedCountryName: "United Kingdom",
      selectedCurrency: "GBP",
      baseAmount: 2000,
      finalAmount: 2000,
      paymentMethod: "STRIPE",
      status: "ACTIVE",
      pricingSnapshot: { legacyProgrammeMonths: 8, agreedMonthlyPence: 2000 },
      payment: {
        create: {
          provider: "STRIPE",
          amount: 16000,
          currency: "GBP",
          status: "SUCCEEDED",
        },
      },
      enrollment: {
        create: {
          userId: result.userId,
          courseId: order.courseId,
          status: "ACTIVE",
          activatedAt: new Date(),
        },
      },
    },
    include: { payment: true, enrollment: true },
  });
  assert.equal(
    (await prisma.course.findUniqueOrThrow({ where: { id: order.courseId } }))
      .slug,
    SIRAH_SLUG,
  );
  enableManual();
  let current = await repriceSirah(
    order.id,
    result.userId,
    0,
    "PK",
    "MONTHLY",
    "BANK_TRANSFER",
  );
  current = await evidence(current, result.userId);
  await approve(current, "new-batch-transfer");
  const preserved = await prisma.registration.findUniqueOrThrow({
    where: { id: old.id },
    include: { payment: true, enrollment: true },
  });
  assert.equal(preserved.finalAmount, 2000);
  assert.equal(preserved.payment!.amount, 16000);
  assert.equal(preserved.payment!.currency, "GBP");
  assert.equal(preserved.enrollment!.id, old.enrollment!.id);
  assert.equal(preserved.enrollment!.registrationId, old.id);
  assert.equal(
    (preserved.pricingSnapshot as { legacyProgrammeMonths: number })
      .legacyProgrammeMonths,
    8,
  );
});

test("a late settled payment records money but cannot reactivate a cancelled enrolment", async () => {
  const { order, userId } = await manualOrder();
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: order.revision,
      action: "CANCEL",
      note: "Student cancelled before transfer settled",
    },
    "admin:test",
  );
  await confirmSirahPayment({
    orderId: order.id,
    eventId: "manual:late-verified",
    provider: "BANK_TRANSFER",
    amountMinor: 350000,
    currency: "PKR",
    actor: "admin:verified-late-transfer",
  });
  const latest = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(latest.paymentState, "PAID");
  assert.equal(latest.enrolmentState, "CANCELLED");
  assert.equal(canAccessSirah(latest), false);
  assert.equal((await publicSirahOrder(order.id, userId)).paidMinor, 350000);
  assert.equal(
    await prisma.sirahNotification.count({
      where: { orderId: order.id, kind: "PAYMENT_RECONCILIATION" },
    }),
    2,
  );
});

test("calendar month boundaries clamp correctly and scheduled access expiry is enforced without cron", () => {
  assert.equal(
    addMonthsClamped(new Date("2024-01-31T12:00:00Z"), 1).toISOString(),
    "2024-02-29T12:00:00.000Z",
  );
  assert.equal(
    addMonthsClamped(new Date("2025-01-31T12:00:00Z"), 1).toISOString(),
    "2025-02-28T12:00:00.000Z",
  );
  assert.equal(
    canAccessSirah(
      {
        enrolmentState: "ACTIVE",
        paidCount: 1,
        programmeEnd: new Date("2030-01-01"),
        accessEndsAt: new Date("2026-01-01"),
      },
      new Date("2026-02-01"),
    ),
    false,
  );
});

test("an out-of-order verified refund cannot release course access or a confirmation group email", async () => {
  const { order } = await manualOrder();
  await holdSirahRefund(
    order.id,
    "manual:refund-before-settlement",
    "PKR",
    350000,
  );
  await confirmSirahPayment({
    orderId: order.id,
    eventId: "manual:settlement-arriving-later",
    provider: "BANK_TRANSFER",
    amountMinor: 350000,
    currency: "PKR",
    actor: "admin:verified-transfer",
  });
  let current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.paymentState, "REFUND_PENDING");
  assert.equal(canAccessSirah(current), false);
  assert.equal(
    await prisma.sirahNotification.count({
      where: { orderId: order.id, kind: "CONFIRMED" },
    }),
    0,
  );
  await recordSirahRefund(
    order.id,
    "manual:refund-before-settlement",
    350000,
    "PKR",
    "admin:verified-refund",
    "Verified refund reconciled after settlement",
  );
  current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.paymentState, "REFUNDED");
  assert.equal(current.enrolmentState, "CANCELLED");
  assert.equal(current.paidMinor, 350000);
  assert.equal(current.refundedMinor, 350000);
});

test("the real Stripe webhook entry verifies signatures before confirming, and duplicate events stay idempotent", async () => {
  const result = await stripeOrder("ANNUAL");
  const order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: result.orderId },
  });
  const fake = fakeStripe(order);
  const sdk = new Stripe("sk_test_synthetic");
  Object.assign(fake.client, { webhooks: sdk.webhooks });
  const payloadText = JSON.stringify({
    id: "evt_synthetic",
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_synthetic",
        metadata: { sirahOrderId: order.id, checkoutToken: "test-checkout" },
      },
    },
  });
  const bad = sdk.webhooks.generateTestHeaderString({
    payload: payloadText,
    secret: "wrong-test-signature-secret",
  });
  await assert.rejects(
    () => handleStripeWebhook({ signature: bad, payloadText }, fake.client),
    /signature/i,
  );
  assert.equal(await prisma.sirahPaymentEvent.count(), 0);
  const signature = sdk.webhooks.generateTestHeaderString({
    payload: payloadText,
    secret: process.env.SIRAH_STRIPE_WEBHOOK_SECRET!,
  });
  await handleStripeWebhook({ signature, payloadText }, fake.client);
  await handleStripeWebhook({ signature, payloadText }, fake.client);
  assert.equal(
    (await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }))
      .paidCount,
    1,
  );
});

test("the PayPal webhook rejects failed signature verification and re-verifies completed captures server-side", async () => {
  enableManual();
  process.env.PAYPAL_CLIENT_ID = "synthetic";
  process.env.PAYPAL_CLIENT_SECRET = "synthetic";
  process.env.SIRAH_PAYPAL_MERCHANT_ID = "MERCHANT_TEST";
  process.env.SIRAH_PAYPAL_WEBHOOK_ID = "WH_TEST";
  process.env.SIRAH_PAYPAL_ANNUAL_CURRENCIES = "GBP";
  const result = await create("GB", "ANNUAL");
  await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "GB",
    "ANNUAL",
    "PAYPAL",
  );
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      providerOrderId: "PP_WEBHOOK",
      checkoutToken: "test-checkout",
      paymentState: "PROCESSING",
    },
  });
  let verified = false;
  global.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/v1/oauth2/token"))
      return Response.json({ access_token: "synthetic" });
    if (url.endsWith("/verify-webhook-signature")) {
      assert.equal(JSON.parse(String(init?.body)).webhook_id, "WH_TEST");
      return Response.json({
        verification_status: verified ? "SUCCESS" : "FAILURE",
      });
    }
    return Response.json({
      id: "PP_WEBHOOK",
      status: "COMPLETED",
      purchase_units: [
        {
          custom_id: result.orderId,
          payee: { merchant_id: "MERCHANT_TEST" },
          payments: {
            captures: [
              {
                id: "CAPTURE_WEBHOOK",
                status: "COMPLETED",
                amount: { currency_code: "GBP", value: "323.89" },
              },
            ],
          },
        },
      ],
    });
  };
  const body = JSON.stringify({
    id: "WH_EVENT",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: "CAPTURE_WEBHOOK",
      custom_id: result.orderId,
      supplementary_data: { related_ids: { order_id: "PP_WEBHOOK" } },
    },
  });
  const request = () =>
    new Request("https://example.test/api/sirah/webhooks/paypal", {
      method: "POST",
      headers: paypalSignatureHeaders,
      body,
    });
  await assert.rejects(() => handleSirahPaypalWebhook(request()), /signature/);
  assert.equal(await prisma.sirahPaymentEvent.count(), 0);
  verified = true;
  await handleSirahPaypalWebhook(request());
  await handleSirahPaypalWebhook(request());
  assert.equal(
    (
      await prisma.sirahOrder.findUniqueOrThrow({
        where: { id: result.orderId },
      })
    ).paidCount,
    1,
  );
});

test("historical pending-order updates preserve the original quote and reject changing its agreed plan", async () => {
  const result = await create();
  const current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: result.orderId },
  });
  const snapshot = {
    selectedPaymentPlanType: "FULL_COURSE",
    fullCourseMonths: 8,
    fullCourseAmount: 16000,
    finalAmount: 2000,
    currency: "GBP",
    display: { finalGbpApprox: 20, fullCourseGbpApprox: 160 },
    allowedPaymentMethodsByPlan: {
      subscription: ["STRIPE"],
      fullCourse: ["STRIPE"],
    },
  };
  const legacy = await prisma.registration.create({
    data: {
      userId: result.userId,
      courseId: current.courseId,
      selectedCountryCode: "GB",
      selectedCountryName: "United Kingdom",
      selectedCurrency: "GBP",
      baseAmount: 2000,
      finalAmount: 2000,
      paymentMethod: "STRIPE",
      status: "PENDING_PAYMENT",
      pricingSnapshot: snapshot,
      payment: {
        create: { provider: "STRIPE", amount: 16000, currency: "GBP" },
      },
      enrollment: {
        create: { userId: result.userId, courseId: current.courseId },
      },
    },
  });
  const { updatePendingRegistration } =
    await import("../services/registration.service");
  const input = {
    registrationId: legacy.id,
    couponCode: undefined,
    userId: result.userId,
    fullName: result.input.fullName,
    phoneCountryCode: "+92",
    phoneNumber: "3001234567",
    countryCode: "GB",
    countryName: "United Kingdom",
    courseSlug: SIRAH_SLUG,
    paymentPlanType: "FULL_COURSE" as const,
    paymentMethod: "STRIPE" as const,
  };
  const saved = await updatePendingRegistration(input);
  assert.equal(saved.paymentRecord.amount, 16000);
  assert.equal(saved.pricing.fullCourseMonths, 8);
  await assert.rejects(
    () =>
      updatePendingRegistration({ ...input, paymentPlanType: "SUBSCRIPTION" }),
    /locked/,
  );
  assert.equal(
    (
      await prisma.payment.findUniqueOrThrow({
        where: { registrationId: legacy.id },
      })
    ).amount,
    16000,
  );
});

test("no group invitation is delivered to a student, including after their payment is refunded", async () => {
  const { order, userId } = await manualOrder();
  process.env.SIRAH_SUPPLIED_GROUP_AUDIENCE = "PAKISTAN";
  process.env.SIRAH_SUPPLIED_GROUP_URL =
    "https://chat.whatsapp.com/SyntheticSuppliedTestInvite";
  const submitted = await evidence(order, userId);
  await approve(submitted);
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: paid.revision,
      action: "REFUND",
      verifiedAmount: "3500",
      currency: "PKR",
      refundReference: "refund-before-delivery",
      note: "Synthetic verified refund",
    },
    "admin:test",
  );
  process.env.RESEND_API_KEY = "synthetic";
  process.env.EMAIL_FROM = "Test Sender <sender@example.test>";
  const requests: { to: string[]; text: string }[] = [];
  global.fetch = async (_input, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "synthetic-email" });
  };
  await dispatchSirahNotifications(order.id);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  assert.equal(
    requests.filter(
      (r) =>
        r.to.includes(user.email) &&
        (r.text.includes("Course group invitation:") || r.text.includes("chat.whatsapp.com")),
    ).length,
    0,
  );
});

test("rollout readiness detects an unmigrated schema without changing existing records", async () => {
  const { sirahSchemaAvailable } = await import("../lib/sirah/readiness");
  assert.equal(await sirahSchemaAvailable(), true);
  await prisma.$executeRawUnsafe(
    "RENAME TABLE `SirahOrder` TO `SirahOrder_rollout_test`",
  );
  try {
    assert.equal(await sirahSchemaAvailable(), false);
    assert.equal(await prisma.user.count(), 0);
  } finally {
    await prisma.$executeRawUnsafe(
      "RENAME TABLE `SirahOrder_rollout_test` TO `SirahOrder`",
    );
  }
  assert.equal(await sirahSchemaAvailable(), true);
});

test("paid international students get no group invitation after first monthly or full upfront settlement", async () => {
  process.env.SIRAH_INTERNATIONAL_GROUP_URL =
    "https://chat.whatsapp.com/SyntheticPaidInternational";
  for (const code of ["PK", "GB", "US", "IN", "AE", "DE"])
    assert.equal(getGroupInvitation(code), null);
  for (const plan of ["MONTHLY", "ANNUAL"] as const) {
    const result = await stripeOrder(plan);
    const order = await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: result.orderId },
    });
    assert.equal(canAccessSirah(order), false);
    assert.equal(
      JSON.stringify(await publicSirahOrder(order.id, result.userId)).includes(
        "SyntheticPaidInternational",
      ),
      false,
    );
    await verifySirahStripeSession(
      order.id,
      "cs_synthetic",
      fakeStripe(order).client,
    );
    const paid = await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    assert.equal(paid.paidCount, 1);
    assert.equal(canAccessSirah(paid), true);
    assert.equal(getGroupInvitation(paid.countryCode), null);
    assert.equal(
      JSON.stringify(await publicSirahOrder(order.id, result.userId)).includes(
        "SyntheticPaidInternational",
      ),
      false,
    );
    // Keep the second fixture's provider identities distinct without changing settled financial rows.
    await prisma.sirahOrder.update({
      where: { id: order.id },
      data: {
        providerOrderId: null,
        checkoutToken: null,
        providerSubscriptionId: null,
      },
    });
  }
});

test("dedicated Sīrah checkout creates a monthly subscription and a single annual card payment", async () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://www.tga-awakening.com/";
  for (const plan of ["MONTHLY", "ANNUAL"] as const) {
    process.env.SIRAH_STRIPE_SECRET_KEY = "sk_test_synthetic";
    process.env.SIRAH_STRIPE_WEBHOOK_SECRET = "whsec_synthetic";
    process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct_synthetic";
    process.env.SIRAH_STRIPE_MONTHLY_CURRENCIES = "GBP";
    process.env.SIRAH_STRIPE_ANNUAL_CURRENCIES = "GBP";
    enableManual();
    const result = await create("GB", plan);
    const order = await repriceSirah(
      result.orderId,
      result.userId,
      0,
      "GB",
      plan,
      "STRIPE",
    );
    let captured: Stripe.Checkout.SessionCreateParams | undefined;
    const fake = {
      accounts: { retrieve: async () => ({ id: "acct_synthetic" }) },
      checkout: {
        sessions: {
          create: async (params: Stripe.Checkout.SessionCreateParams) => {
            captured = params;
            return {
              id: `cs_${plan}`,
              url: "https://checkout.stripe.com/synthetic-only",
            };
          },
        },
      },
    } as unknown as Stripe;
    await startSirahCheckout(
      order.id,
      result.userId,
      order.revision,
      approvedTestTerms.version,
      fake,
      "https://tga-awakening.com",
    );
    assert.equal(
      new URL(captured!.success_url!).origin,
      "https://tga-awakening.com",
    );
    assert.equal(
      new URL(captured!.cancel_url!).origin,
      "https://tga-awakening.com",
    );
    assert.equal(
      captured!.mode,
      plan === "MONTHLY" ? "subscription" : "payment",
    );
    assert.equal(captured!.payment_method_types, undefined);
    assert.deepEqual(
      (captured as Stripe.Checkout.SessionCreateParams & { managed_payments: { enabled: boolean } }).managed_payments,
      { enabled: false },
    );
    assert.equal(
      captured!.line_items![0].price_data!.unit_amount,
      plan === "MONTHLY" ? 2999 : 32389,
    );
    assert.equal(
      captured!.line_items![0].price_data!.recurring?.interval,
      plan === "MONTHLY" ? "month" : undefined,
    );
    // Cohort billing cycle: a monthly card subscription charges the first
    // month now (a one-off line) and then renews on the 7th, via a trial
    // that ends on the student's first renewal.
    const saved = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
    if (plan === "MONTHLY") {
      const firstDue = firstRenewalAfterPayment(new Date(), DEFAULT_SIRAH_CYCLE);
      assert.equal(saved.cycleBillingDay, 7);
      assert.equal(saved.cycleGraceDay, 15);
      assert.equal(saved.cycleFirstDueAt?.getTime(), firstDue.getTime());
      assert.equal(captured!.subscription_data?.trial_end, Math.floor(firstDue.getTime() / 1000));
      assert.equal(captured!.subscription_data?.billing_cycle_anchor, undefined);
      assert.equal(captured!.line_items!.length, 2);
      assert.equal(captured!.line_items![1].price_data!.unit_amount, 2999);
      assert.equal(captured!.line_items![1].price_data!.recurring, undefined);
    } else {
      assert.equal(saved.cycleFirstDueAt, null);
      assert.equal(captured!.line_items!.length, 1);
    }
    assert.equal(
      (await publicSirahOrder(order.id, result.userId)).paymentState,
      "PROCESSING",
    );
    assert.equal(
      canAccessSirah(
        await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }),
      ),
      false,
    );
  }
});

test("legacy credentials never enable Sīrah cards and live needs exact route verification", () => {
  enableManual();
  process.env.STRIPE_SECRET_KEY = "sk_test_old_batch_only";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_old_batch_only";
  process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct_synthetic";
  process.env.SIRAH_STRIPE_MONTHLY_CURRENCIES = "GBP";
  process.env.SIRAH_STRIPE_MONTHLY_COUNTRIES = "GB";
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "MONTHLY"), false);
  process.env.SIRAH_STRIPE_SECRET_KEY = "sk_live_synthetic_only";
  process.env.SIRAH_STRIPE_WEBHOOK_SECRET = "whsec_synthetic_only";
  process.env.SIRAH_LIVE_PAYMENTS_APPROVED = "true";
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "MONTHLY"), false);
  process.env.SIRAH_STRIPE_MONTHLY_VERIFIED_ROUTES = "GB:GBP";
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "MONTHLY"), true);
  delete process.env.SIRAH_LIVE_PAYMENTS_APPROVED;
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "MONTHLY"), false);
});

test("Pakistan monthly selection switches server payable totals and card Checkout charges only the automatic rate", async () => {
  enableManual();
  Object.assign(process.env, {
    SIRAH_STRIPE_SECRET_KEY: "sk_test_synthetic",
    SIRAH_STRIPE_WEBHOOK_SECRET: "whsec_synthetic",
    SIRAH_STRIPE_ACCOUNT_ID: "acct_synthetic",
    SIRAH_STRIPE_MONTHLY_CURRENCIES: "PKR",
    SIRAH_PK_RECURRING_VERIFIED: "true",
  });
  const result = await create("PK", "MONTHLY");
  let order = await publicSirahOrder(result.orderId, result.userId);
  assert.equal(order.amountMinor, 300000);
  assert.equal(order.totalMinor, 3600000);
  order = await repriceSirah(
    order.id,
    result.userId,
    order.revision,
    "PK",
    "MONTHLY",
    "BANK_TRANSFER",
  );
  assert.equal(order.amountMinor, 350000);
  assert.equal(order.totalMinor, 4200000);
  order = await repriceSirah(
    order.id,
    result.userId,
    order.revision,
    "PK",
    "MONTHLY",
    "STRIPE",
  );
  assert.equal(order.amountMinor, 300000);
  assert.equal(order.totalMinor, 3600000);
  let chargedMinor: number | null | undefined;
  const fake = {
    accounts: { retrieve: async () => ({ id: "acct_synthetic" }) },
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          chargedMinor = params.line_items![0].price_data!.unit_amount;
          return {
            id: "cs_pk_synthetic",
            url: "https://checkout.stripe.com/test-only",
          };
        },
      },
    },
  } as unknown as Stripe;
  await startSirahCheckout(
    order.id,
    result.userId,
    order.revision,
    approvedTestTerms.version,
    fake,
  );
  assert.equal(chargedMinor, 300000);
});

test("pending payment email has an expiring scoped link, is deduplicated and resolves the same paid registration", async () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test";
  const result = await create();
  const notice = await prisma.sirahNotification.findFirstOrThrow({
    where: {
      orderId: result.orderId,
      kind: "REGISTERED",
      toEmail: result.input.email,
    },
  });
  const mail = notice.payload as {
    subject: string;
    text: string;
    html: string;
  };
  assert.equal(mail.subject, "Complete your Sīrah registration");
  assert.match(mail.html, />Complete my payment<\/a>/);
  const token = mail.text.match(/#payment=([A-Za-z0-9_-]{43})/)![1];
  assert.ok(token);
  assert.equal(mail.text.includes(`?email=`), false);
  const grant = await resolveSirahResumeToken(token);
  assert.equal(grant?.orderId, result.orderId);
  assert.equal(grant?.order.userId, result.userId);
  assert.equal(grant?.tokenHash, resumeHash(token));
  assert.notEqual(grant?.tokenHash, token);
  assert.equal(await resolveSirahResumeToken(token + "bad"), null);
  await registerSirah(result.input, result.userId);
  assert.equal(
    await prisma.sirahResumeLink.count({ where: { orderId: result.orderId } }),
    1,
  );
  assert.equal(
    await prisma.sirahNotification.count({
      where: {
        orderId: result.orderId,
        kind: "REGISTERED",
        toEmail: result.input.email,
      },
    }),
    1,
  );
  await prisma.$transaction((tx) =>
    queueSirahNotice(tx, result.orderId, "PAYMENT_RESUME", "test-hour"),
  );
  await prisma.$transaction((tx) =>
    queueSirahNotice(tx, result.orderId, "PAYMENT_RESUME", "test-hour"),
  );
  assert.equal(
    await prisma.sirahNotification.count({
      where: { orderId: result.orderId, kind: "PAYMENT_RESUME" },
    }),
    1,
  );
  assert.equal(await prisma.sirahOrder.count(), 1);
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: { paymentState: "PAID" },
  });
  assert.equal(
    (await resolveSirahResumeToken(token))?.order.paymentState,
    "PAID",
  );
  await dispatchSirahNotifications(result.orderId);
  assert.equal(
    (
      await prisma.sirahNotification.findUniqueOrThrow({
        where: { id: notice.id },
      })
    ).state,
    "SUPERSEDED",
  );
  await prisma.$transaction((tx) =>
    queueSirahNotice(tx, result.orderId, "PAYMENT_RESUME", "later-hour"),
  );
  assert.equal(
    await prisma.sirahNotification.count({
      where: { orderId: result.orderId, kind: "PAYMENT_RESUME" },
    }),
    1,
  );
  await prisma.sirahResumeLink.updateMany({
    where: { orderId: result.orderId },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal(await resolveSirahResumeToken(token), null);
});

test("combined registration uses server method-specific pricing and rejects unapproved methods before creating an account", async () => {
  const invalid = { ...payload(), method: "STRIPE" as const };
  await assert.rejects(() => registerSirah(invalid), /no longer available/);
  assert.equal(await prisma.user.count(), 0);
  enableManual();
  const input = { ...payload(), method: "BANK_TRANSFER" as const };
  const result = await registerSirah(input);
  const order = await publicSirahOrder(result.orderId, result.userId);
  assert.equal(order.method, "BANK_TRANSFER");
  assert.equal(order.amountMinor, 350000);
  assert.equal(order.terms?.version, approvedTestTerms.version);
  assert.equal(order.paymentState, "UNPAID");
  assert.equal(order.enrolmentState, "PENDING");
  assert.equal(await prisma.registration.count(), 0);
  const again = await registerSirah(input, result.userId);
  assert.equal(again.orderId, order.id);
  assert.equal(await prisma.sirahOrder.count(), 1);
});

test("production apex and www origins are accepted with an internal app URL, while unrelated origins remain denied", () => {
  const internal = "http://new-tga-website.internal:8080/api/sirah/orders";
  const configured = "https://www.tga-awakening.com/";
  assert.equal(
    sirahOriginAllowed("https://tga-awakening.com", internal, configured),
    true,
  );
  assert.equal(
    sirahOriginAllowed("https://www.tga-awakening.com", internal, configured),
    true,
  );
  for (const origin of [
    "https://evil.example",
    "https://tga-awakening.com.evil.example",
    "http://tga-awakening.com",
    "null",
  ])
    assert.equal(sirahOriginAllowed(origin, internal, configured), false);
  assert.equal(
    sirahOriginAllowed(
      "https://tga-awakening.com",
      internal,
      "https://another.example",
    ),
    false,
  );
  assert.equal(
    sirahOriginAllowed(
      "http://localhost:3001",
      "http://localhost:3001/api/sirah/orders",
      "http://localhost:3001",
    ),
    true,
  );
});

test("Pakistan never offers PayPal, including with otherwise configured GBP routes", () => {
  enableManual();
  Object.assign(process.env, {
    PAYPAL_ENV: "sandbox",
    PAYPAL_CLIENT_ID: "synthetic",
    PAYPAL_CLIENT_SECRET: "synthetic",
    SIRAH_PAYPAL_MERCHANT_ID: "MERCHANT_TEST",
    SIRAH_PAYPAL_WEBHOOK_ID: "WEBHOOK_TEST",
    SIRAH_PAYPAL_PRODUCT_ID: "PROD_TEST",
    SIRAH_PAYPAL_MONTHLY_CURRENCIES: "GBP",
    SIRAH_PAYPAL_MONTHLY_PLAN_GBP: "P-VOLUNTARY",
    SIRAH_PAYPAL_ANNUAL_CURRENCIES: "GBP",
  });
  assert.equal(methodAvailable("PAYPAL", "PK", "GBP", "MONTHLY"), false);
  assert.equal(methodAvailable("PAYPAL", "PK", "GBP", "ANNUAL"), false);
  assert.equal(methodAvailable("PAYPAL", "GB", "GBP", "MONTHLY"), true);
});

test("PayPal reuses only a fully matching Sīrah plan and leaves incompatible preferred plans untouched", async () => {
  const plan = (id: string, outstanding = false) => ({
    id,
    status: "ACTIVE",
    product_id: "PROD_TEST",
    quantity_supported: false,
    billing_cycles: [
      {
        tenure_type: "REGULAR",
        sequence: 1,
        total_cycles: 12,
        frequency: { interval_unit: "MONTH", interval_count: 1 },
        pricing_scheme: {
          fixed_price: { currency_code: "GBP", value: "29.99" },
        },
      },
    ],
    payment_preferences: {
      auto_bill_outstanding: outstanding,
      payment_failure_threshold: 1,
      setup_fee: { currency_code: "GBP", value: "0.00" },
    },
    taxes: null,
  });
  for (const outstanding of [false, true]) {
    enableManual();
    Object.assign(process.env, {
      PAYPAL_ENV: "sandbox",
      PAYPAL_CLIENT_ID: "synthetic",
      PAYPAL_CLIENT_SECRET: "synthetic",
      SIRAH_PAYPAL_MERCHANT_ID: "MERCHANT_TEST",
      SIRAH_PAYPAL_WEBHOOK_ID: "WEBHOOK_TEST",
      SIRAH_PAYPAL_PRODUCT_ID: "PROD_TEST",
      SIRAH_PAYPAL_MONTHLY_CURRENCIES: "GBP",
      SIRAH_PAYPAL_MONTHLY_PLAN_GBP: "P-PREFERRED",
    });
    const result = await create("GB");
    const order = await repriceSirah(
      result.orderId,
      result.userId,
      0,
      "GB",
      "MONTHLY",
      "PAYPAL",
    );
    let created = 0;
    let selected: unknown;
    let createBody: Record<string, unknown> | undefined;
    global.fetch = async (raw, init) => {
      const url = String(raw);
      const method = init?.method || "GET";
      const response = (data: unknown) =>
        new Response(JSON.stringify(data), {
          headers: { "Content-Type": "application/json" },
        });
      if (url.endsWith("/v1/oauth2/token"))
        return response({ access_token: "synthetic" });
      if (url.endsWith("/v1/billing/plans/P-PREFERRED") && method === "GET")
        return response(plan("P-PREFERRED", outstanding));
      if (url.endsWith("/v1/billing/plans") && method === "POST") {
        created++;
        createBody = JSON.parse(String(init?.body));
        return response(plan("P-NEW"));
      }
      if (url.endsWith("/v1/billing/plans/P-NEW") && method === "GET")
        return response(plan("P-NEW"));
      if (url.endsWith("/v1/billing/subscriptions") && method === "POST") {
        selected = JSON.parse(String(init?.body)).plan_id;
        return response({
          id: `I-TEST-${outstanding}`,
          links: [
            {
              rel: "approve",
              href: "https://www.sandbox.paypal.com/synthetic-approval",
            },
          ],
        });
      }
      throw new Error(`Unexpected provider test request: ${method} ${url}`);
    };
    if (outstanding) {
      await assert.rejects(
        () => startSirahCheckout(order.id, result.userId, order.revision, approvedTestTerms.version),
        /Outstanding-balance/,
      );
      assert.equal(selected, undefined);
      assert.equal(created, 0, "Checkout must never provision a per-student plan");
      assert.equal(createBody, undefined);
    } else {
      await startSirahCheckout(order.id, result.userId, order.revision, approvedTestTerms.version);
      assert.equal(created, 0);
      assert.equal(selected, "P-PREFERRED");
    }
    const stored = await publicSirahOrder(order.id, result.userId);
    assert.equal(stored.paidMinor, 0);
    assert.equal(stored.enrolmentState, "PENDING");
  }
});

test("PayPal upfront rejects an altered approved quote before capturing any funds", async () => {
  enableManual();
  Object.assign(process.env, {
    PAYPAL_ENV: "sandbox",
    PAYPAL_CLIENT_ID: "synthetic",
    PAYPAL_CLIENT_SECRET: "synthetic",
    SIRAH_PAYPAL_MERCHANT_ID: "MERCHANT_TEST",
    SIRAH_PAYPAL_WEBHOOK_ID: "WEBHOOK_TEST",
    SIRAH_PAYPAL_ANNUAL_CURRENCIES: "GBP",
  });
  const result = await create("GB", "ANNUAL");
  const order = await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "GB",
    "ANNUAL",
    "PAYPAL",
  );
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { providerOrderId: "PP-QUOTE-TEST", paymentState: "PROCESSING" },
  });
  let captures = 0;
  for (const bad of ["merchant", "amount", "currency"]) {
    global.fetch = async (raw, init) => {
      const url = String(raw);
      const response = (data: unknown) =>
        new Response(JSON.stringify(data), {
          headers: { "Content-Type": "application/json" },
        });
      if (url.endsWith("/v1/oauth2/token"))
        return response({ access_token: "synthetic" });
      if (url.endsWith("/v2/checkout/orders/PP-QUOTE-TEST"))
        return response({
          id: "PP-QUOTE-TEST",
          status: "APPROVED",
          purchase_units: [
            {
              custom_id: order.id,
              payee: {
                merchant_id:
                  bad === "merchant" ? "WRONG_MERCHANT" : "MERCHANT_TEST",
              },
              amount: {
                currency_code: bad === "currency" ? "USD" : "GBP",
                value: bad === "amount" ? "1.00" : "323.89",
              },
            },
          ],
        });
      if (url.endsWith("/capture") && init?.method === "POST") {
        captures++;
        throw new Error("Capture must not be called for an altered quote.");
      }
      throw new Error(`Unexpected provider request: ${url}`);
    };
    await assert.rejects(
      () => verifySirahPaypal(order.id, "PP-QUOTE-TEST", true),
      /merchant, amount or currency/,
    );
  }
  assert.equal(captures, 0);
  const pending = await publicSirahOrder(order.id, result.userId);
  assert.equal(pending.paidMinor, 0);
  assert.equal(pending.enrolmentState, "PENDING");
});

test("a verified PayPal order-approval webhook uses existing capture checks and duplicate delivery enrols once", async () => {
  enableManual();
  Object.assign(process.env, {
    PAYPAL_ENV: "sandbox",
    PAYPAL_CLIENT_ID: "synthetic",
    PAYPAL_CLIENT_SECRET: "synthetic",
    SIRAH_PAYPAL_MERCHANT_ID: "MERCHANT_TEST",
    SIRAH_PAYPAL_WEBHOOK_ID: "WEBHOOK_TEST",
    SIRAH_PAYPAL_ANNUAL_CURRENCIES: "GBP",
  });
  const result = await create("GB", "ANNUAL");
  const order = await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "GB",
    "ANNUAL",
    "PAYPAL",
  );
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { providerOrderId: "PP-APPROVED-HOOK", paymentState: "PROCESSING" },
  });
  let captures = 0;
  const payment = () => ({
    id: "PP-APPROVED-HOOK",
    status: captures ? "COMPLETED" : "APPROVED",
    purchase_units: [
      {
        custom_id: order.id,
        payee: { merchant_id: "MERCHANT_TEST" },
        amount: { currency_code: "GBP", value: "323.89" },
        ...(captures
          ? {
              payments: {
                captures: [
                  {
                    id: "CAPTURE-APPROVED-HOOK",
                    status: "COMPLETED",
                    amount: { currency_code: "GBP", value: "323.89" },
                  },
                ],
              },
            }
          : {}),
      },
    ],
  });
  global.fetch = async (raw, init) => {
    const url = String(raw);
    const response = (data: unknown) =>
      new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json" },
      });
    if (url.endsWith("/v1/oauth2/token"))
      return response({ access_token: "synthetic" });
    if (url.endsWith("/v1/notifications/verify-webhook-signature"))
      return response({ verification_status: "SUCCESS" });
    if (url.endsWith("/v2/checkout/orders/PP-APPROVED-HOOK"))
      return response(payment());
    if (
      url.endsWith("/v2/checkout/orders/PP-APPROVED-HOOK/capture") &&
      init?.method === "POST"
    ) {
      captures++;
      return response(payment());
    }
    throw new Error(`Unexpected provider request: ${url}`);
  };
  const request = () =>
    new Request("https://example.test/api/sirah/webhooks/paypal", {
      method: "POST",
      headers: paypalSignatureHeaders,
      body: JSON.stringify({
        id: "EVENT-APPROVED-HOOK",
        event_type: "CHECKOUT.ORDER.APPROVED",
        resource: { id: "PP-APPROVED-HOOK" },
      }),
    });
  await handleSirahPaypalWebhook(request());
  await handleSirahPaypalWebhook(request());
  assert.equal(captures, 1);
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(paid.paymentState, "PAID");
  assert.equal(paid.paidCount, 1);
  assert.equal(paid.enrolmentState, "ACTIVE");
  assert.equal(
    await prisma.enrollment.count({ where: { userId: result.userId } }),
    1,
  );
});

for (const method of ["BANK_TRANSFER", "JAZZCASH"] as const) {
  test(`saved ${method} proof remains private and reviewable after new-payment approval is disabled`, async () => {
    const saved = await manualOrder();
    const locked = method === "JAZZCASH"
      ? await repriceSirah(saved.orderId, saved.userId, saved.order.revision, "PK", "MONTHLY", method)
      : saved.order;
    process.env.SIRAH_MANUAL_ACCOUNTS_VERIFIED = "false";
    delete process.env.SIRAH_MONTHLY_TERMS_JSON;
    const current = await publicSirahOrder(locked.id, saved.userId);
    assert.equal(current.manualEvidenceAllowed, true);
    assert.equal(current.terms?.version, approvedTestTerms.version);
    assert.deepEqual(current.methods, []);
    assert.deepEqual(current.manualAccounts, []);
    await assert.rejects(() => publicSirahOrder(locked.id, "unrelated-student"), /not found/);
    await assert.rejects(() => repriceSirah(locked.id, saved.userId, current.revision, "PK", "MONTHLY", method), /not approved/);
    const usersBefore = await prisma.user.count();
    await assert.rejects(() => registerSirah({ ...payload(), method }), /no longer available/);
    assert.equal(await prisma.user.count(), usersBefore);
    const unselected = await create();
    const newOrder = await publicSirahOrder(unselected.orderId, unselected.userId);
    assert.equal(newOrder.manualEvidenceAllowed, false);
    assert.deepEqual(newOrder.methods, []);
    assert.deepEqual(newOrder.manualAccounts, []);

    await assert.rejects(() => evidence(current, "unrelated-student"), /not found/);
    const submitted = await evidence(current, saved.userId);
    assert.equal(submitted.paymentState, "AWAITING_REVIEW");
    assert.equal(submitted.enrolmentState, "PENDING");
    await assert.rejects(() => evidence(current, saved.userId), /already being reviewed/);
    assert.equal(await prisma.sirahReceipt.count({ where: { orderId: locked.id } }), 1);
    assert.equal(await prisma.enrollment.count(), 0);
    assert.equal(canAccessSirah(await prisma.sirahOrder.findUniqueOrThrow({where:{id:locked.id}})), false);
    await assert.rejects(() => readSirahReceipt(submitted.receipts[0].id, "unrelated-student", false), /not found/);
    const dashboard = await listSirahAdmin(new URLSearchParams({ payment: "AWAITING_REVIEW" }));
    assert.ok(dashboard.rows.some(row => row.id === locked.id));
    await actOnSirahOrder({orderId: locked.id, revision: submitted.revision, action: "REJECT", note: "Please upload a clearer receipt"}, "admin:test");
    const rejected = await publicSirahOrder(locked.id, saved.userId);
    assert.equal(rejected.paymentState, "REJECTED");
    assert.equal(rejected.manualEvidenceAllowed, true);
    const notice = await prisma.sirahNotification.findFirstOrThrow({where:{orderId:locked.id, kind:"REJECTED", toEmail:{endsWith:"@example.test"}}});
    assert.match(JSON.stringify(notice.payload), /clearer receipt/);
    const replacement = await evidence(rejected, saved.userId);
    assert.equal(replacement.receipts.length, 2);
    const outcomes = await Promise.allSettled([approve(replacement, "old-transfer-a", "admin:A"), approve(replacement, "old-transfer-b", "admin:B")]);
    assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
    const paid = await publicSirahOrder(locked.id, saved.userId);
    assert.equal(paid.paymentState, "PAID");
    assert.equal(paid.enrolmentState, "ACTIVE");
    assert.equal(await prisma.enrollment.count({where:{userId:saved.userId}}), 1);
    assert.equal(await prisma.enrollment.count({where:{userId:unselected.userId}}), 0);
  });
}

test("unsigned or malformed PayPal deliveries are rejected before contacting a provider", async () => {
  let providerCalls = 0;
  global.fetch = async () => { providerCalls++; throw Error("Provider must not be called"); };
  const validBody = JSON.stringify({id:"SYNTHETIC",event_type:"CHECKOUT.ORDER.APPROVED",resource:{id:"SYNTHETIC"}});
  for (const missing of Object.keys(paypalSignatureHeaders)) {
    const headers = new Headers(paypalSignatureHeaders);
    headers.delete(missing);
    await assert.rejects(() => handleSirahPaypalWebhook(new Request("https://example.test/webhook",{method:"POST",headers,body:validBody})), {status:400});
  }
  for (const body of ["not-json", "null", '"string"', "{}", JSON.stringify({id:"EVENT",event_type:"CHECKOUT.ORDER.APPROVED",resource:[]})]) {
    await assert.rejects(() => handleSirahPaypalWebhook(new Request("https://example.test/webhook",{method:"POST",headers:paypalSignatureHeaders,body})), {status:400});
  }
  assert.equal(providerCalls,0);
  assert.equal(await prisma.sirahPaymentEvent.count(),0);
  assert.equal(await prisma.enrollment.count(),0);
});

test("manual receiving accounts can be approved independently without changing legacy shared approval", () => {
  enableManual();
  process.env.SIRAH_MANUAL_ACCOUNTS_VERIFIED = "false";
  process.env.SIRAH_BANK_TRANSFER_VERIFIED = "true";
  process.env.SIRAH_JAZZCASH_VERIFIED = "false";
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "MONTHLY"), true);
  assert.equal(methodAvailable("JAZZCASH", "PK", "PKR", "MONTHLY"), false);
  assert.equal(methodAvailable("BANK_TRANSFER", "GB", "GBP", "MONTHLY"), false);
  process.env.SIRAH_BANK_TRANSFER_VERIFIED = "false";
  process.env.SIRAH_JAZZCASH_VERIFIED = "true";
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "MONTHLY"), false);
  assert.equal(methodAvailable("JAZZCASH", "PK", "PKR", "MONTHLY"), true);
  process.env.SIRAH_MANUAL_ACCOUNTS_VERIFIED = "true";
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "MONTHLY"), false);
  delete process.env.SIRAH_BANK_TRANSFER_VERIFIED;
  delete process.env.SIRAH_JAZZCASH_VERIFIED;
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "MONTHLY"), true);
  assert.equal(methodAvailable("JAZZCASH", "PK", "PKR", "MONTHLY"), true);
});

async function voluntaryPaypalOrder() {
  const terms = {
    ...approvedTestTerms,
    cancellationTiming: "PERIOD_END",
    failedPaymentAccess: "PAUSE",
    failedPaymentGraceDays: 7,
  };
  Object.assign(process.env, {
    PAYPAL_ENV: "sandbox",
    PAYPAL_CLIENT_ID: "synthetic",
    PAYPAL_CLIENT_SECRET: "synthetic",
    SIRAH_PAYPAL_MERCHANT_ID: "MERCHANT_TEST",
    SIRAH_PAYPAL_WEBHOOK_ID: "WH_TEST",
    SIRAH_PAYPAL_PRODUCT_ID: "PROD_TEST",
    SIRAH_PAYPAL_MONTHLY_CURRENCIES: "GBP",
    SIRAH_PAYPAL_MONTHLY_PLAN_GBP: "P-VOLUNTARY",
    SIRAH_MONTHLY_TERMS_JSON: JSON.stringify(terms),
  });
  const result = await create("GB", "MONTHLY");
  await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "GB",
    "MONTHLY",
    "PAYPAL",
  );
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      providerSubscriptionId: "I-VOLUNTARY",
      providerPlanId: "P-VOLUNTARY",
    },
  });
  await confirmSirahPayment({
    orderId: result.orderId,
    eventId: "paypal:sale:first",
    provider: "PAYPAL",
    currency: "GBP",
    amountMinor: 2999,
    actor: "provider:test",
  });
  return {
    ...result,
    order: await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: result.orderId },
    }),
  };
}

test("PayPal voluntary period-end cancellation verifies stopped billing and duplicate events preserve paid access", async () => {
  const { order } = await voluntaryPaypalOrder();
  assert.equal(methodAvailable("PAYPAL", "GB", "GBP", "MONTHLY"), true);
  const end = order.nextBillingAt!;
  let cancelled = false;
  let calls = 0;
  global.fetch = async (raw) => {
    const url = String(raw);
    if (url.endsWith("/oauth2/token"))
      return Response.json({ access_token: "synthetic" });
    if (url.endsWith("/cancel")) {
      calls++;
      cancelled = true;
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/verify-webhook-signature"))
      return Response.json({ verification_status: "SUCCESS" });
    if (url.endsWith("/I-VOLUNTARY"))
      return Response.json({
        custom_id: order.id,
        plan_id: "P-VOLUNTARY",
        status: cancelled ? "CANCELLED" : "ACTIVE",
      });
    throw Error("Unexpected provider request");
  };
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: order.revision,
      action: "CANCEL",
      note: "Stop future voluntary payments",
    },
    "student:test",
  );
  const current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(calls, 1);
  assert.equal(current.paymentState, "PAID");
  assert.equal(current.enrolmentState, "ACTIVE");
  assert.equal(current.nextBillingAt, null);
  assert.equal(current.accessEndsAt?.getTime(), end.getTime());
  assert.equal(canAccessSirah(current, new Date(end.getTime() - 1)), true);
  assert.equal(canAccessSirah(current, end), false);
  for (let i = 0; i < 2; i++)
    await handleSirahPaypalWebhook(
      new Request("https://example.test/webhook", {
        method: "POST",
        headers: paypalSignatureHeaders,
        body: JSON.stringify({
          id: "CANCEL-EVENT",
          event_type: "BILLING.SUBSCRIPTION.CANCELLED",
          resource: { id: "I-VOLUNTARY" },
        }),
      }),
    );
  assert.equal(
    (
      await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })
    ).accessEndsAt?.getTime(),
    end.getTime(),
  );
  assert.equal(
    await prisma.sirahPaymentEvent.count({ where: { kind: "REFUND" } }),
    0,
  );
  await cancelSirahProvider(current, "PERIOD_END");
  assert.equal(calls, 1);
});

test("PayPal cancellation cannot report success when provider status or ownership is unverified", async () => {
  const { order } = await voluntaryPaypalOrder();
  let wrong = false;
  global.fetch = async (raw) => {
    const url = String(raw);
    if (url.endsWith("/oauth2/token"))
      return Response.json({ access_token: "synthetic" });
    if (url.endsWith("/cancel")) return new Response(null, { status: 204 });
    return Response.json({
      custom_id: wrong ? "another-order" : order.id,
      plan_id: "P-VOLUNTARY",
      status: "ACTIVE",
    });
  };
  await assert.rejects(
    () =>
      actOnSirahOrder(
        {
          orderId: order.id,
          revision: order.revision,
          action: "CANCEL",
          note: "Stop future payments",
        },
        "student:test",
      ),
    /not confirmed/,
  );
  assert.equal(
    (await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }))
      .cancelledAt,
    null,
  );
  wrong = true;
  await assert.rejects(
    () => cancelSirahProvider(order, "PERIOD_END"),
    /ownership/,
  );
});

test("failed renewals have a non-extending seven-day grace and recover only after one verified settlement", async () => {
  const { order } = await voluntaryPaypalOrder();
  const due = new Date(Date.now() - 86400000);
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { nextBillingAt: due },
  });
  await markSirahProviderFailure(order, "paypal:failure:first");
  let current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.paymentState, "FAILED");
  assert.equal(current.enrolmentState, "ACTIVE");
  const expiry = current.accessEndsAt!;
  assert.equal(expiry.getTime(), due.getTime() + 7 * 86400000);
  assert.equal(canAccessSirah(current, new Date(expiry.getTime() - 1)), true);
  assert.equal(canAccessSirah(current, expiry), false);
  await markSirahProviderFailure(current, "paypal:failure:retry");
  current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.accessEndsAt?.getTime(), expiry.getTime());
  const notice = await prisma.sirahNotification.findFirstOrThrow({
    where: {
      orderId: order.id,
      kind: "FAILED",
      toEmail: { endsWith: "@example.test" },
    },
  });
  assert.match(JSON.stringify(notice.payload), /register#payment=/);
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { accessEndsAt: new Date(Date.now() - 1000) },
  });
  global.fetch = async () => {
    throw Error("Grace expiry must not cancel an existing subscription");
  };
  await maintainSirahOrders();
  current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.enrolmentState, "PENDING");
  assert.equal(current.cancelledAt, null);
  assert.equal(current.providerSubscriptionId, "I-VOLUNTARY");
  const payment = {
    orderId: order.id,
    eventId: "paypal:sale:renewal",
    provider: "PAYPAL" as const,
    currency: "GBP",
    amountMinor: 2999,
    actor: "provider:test",
  };
  await confirmSirahPayment(payment);
  await confirmSirahPayment(payment);
  current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.paymentState, "PAID");
  assert.equal(current.accessEndsAt, null);
  assert.equal(current.paidCount, 2);
  assert.equal(canAccessSirah(current), true);
  assert.equal(
    await prisma.enrollment.count({ where: { userId: order.userId } }),
    1,
  );
});

test("upfront refunds use collected minor units, fully unused calendar months and subtract prior refunds", () => {
  for (const [unused, expected] of [
    [6, 16194],
    [3, 8097],
    [0, 0],
    [12, 32389],
  ])
    assert.equal(
      calculateSirahAnnualRefund({
        collectedMinor: 32389,
        refundedMinor: 0,
        unusedEligibleMonths: unused,
        currency: "GBP",
      }).additionalRefundMinor,
      expected,
    );
  assert.equal(
    calculateSirahAnnualRefund({
      collectedMinor: 32389,
      refundedMinor: 10000,
      unusedEligibleMonths: 6,
      currency: "GBP",
    }).additionalRefundMinor,
    6194,
  );
  assert.equal(
    calculateSirahAnnualRefund({
      collectedMinor: 91800,
      refundedMinor: 0,
      unusedEligibleMonths: 6,
      currency: "BHD",
    }).additionalRefundMinor,
    45900,
  );
  assert.equal(
    calculateSirahAnnualRefund({
      collectedMinor: 100,
      refundedMinor: 70,
      unusedEligibleMonths: 6,
      currency: "GBP",
    }).additionalRefundMinor,
    0,
  );
  assert.throws(() =>
    calculateSirahAnnualRefund({
      collectedMinor: 100,
      refundedMinor: 101,
      unusedEligibleMonths: 6,
      currency: "GBP",
    }),
  );
  assert.throws(() =>
    calculateSirahAnnualRefund({
      collectedMinor: 100,
      refundedMinor: 0,
      unusedEligibleMonths: 6.5,
      currency: "GBP",
    }),
  );
  const start = new Date("2026-01-31T12:00:00Z");
  const boundary = addMonthsClamped(start, 6);
  assert.equal(
    calculateSirahAnnualUnusedMonths(start, boundary).unusedEligibleMonths,
    6,
  );
  const partial = calculateSirahAnnualUnusedMonths(
    start,
    new Date(boundary.getTime() + 1),
  );
  assert.equal(partial.unusedEligibleMonths, 5);
  assert.equal(
    partial.paidThrough.getTime(),
    addMonthsClamped(start, 7).getTime(),
  );
});

test("student upfront refund requests are private, deduplicated and calculation is audited without issuing funds", async () => {
  enableManual();
  const result = await create("PK", "ANNUAL");
  const selected = await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "PK",
    "ANNUAL",
    "BANK_TRANSFER",
  );
  const submitted = await evidence(selected, result.userId);
  await actOnSirahOrder(
    {
      orderId: selected.id,
      revision: submitted.revision,
      action: "APPROVE",
      verifiedAmount: "32400",
      currency: "PKR",
      transactionReference: "ANNUAL-PAID",
      verifiedTransfer: true,
    },
    "admin:test",
  );
  let order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: selected.id },
  });
  await assert.rejects(
    () =>
      requestSirahAnnualRefund(
        order.id,
        "someone-else",
        order.revision,
        "Review unused months",
      ),
    /not found/,
  );
  await requestSirahAnnualRefund(
    order.id,
    result.userId,
    order.revision,
    "Review unused months",
  );
  assert.equal(
    (
      await requestSirahAnnualRefund(
        order.id,
        result.userId,
        order.revision,
        "Duplicate review",
      )
    ).duplicate,
    true,
  );
  const quote = await quoteSirahAnnualRefund(
    order.id,
    order.revision,
    6,
    "admin:test",
  );
  assert.equal(quote.additionalRefundMinor, 1620000);
  assert.equal(quote.policyApprovalRequired, true);
  assert.equal(
    await prisma.sirahAudit.count({
      where: { orderId: order.id, action: "REFUND_REQUESTED" },
    }),
    1,
  );
  assert.equal(
    await prisma.sirahAudit.count({
      where: { orderId: order.id, action: "ANNUAL_REFUND_QUOTED" },
    }),
    1,
  );
  assert.equal(
    (await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }))
      .refundedMinor,
    0,
  );
  assert.equal(
    await prisma.sirahPaymentEvent.count({ where: { kind: "REFUND" } }),
    0,
  );
  await recordSirahRefund(
    order.id,
    "manual:prior-partial",
    100000,
    "PKR",
    "admin:test",
    "Verified partial refund",
  );
  order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(
    (await quoteSirahAnnualRefund(order.id, order.revision, 6, "admin:test"))
      .additionalRefundMinor,
    1520000,
  );
});

test("Stripe cancellation verifies the final provider state without proration or automatic refunds", async () => {
  process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct-test";
  let stopped = false;
  let periodEnd = false;
  let unconfirmed = false;
  const order = {
    id: "ORDER-STRIPE-CANCEL",
    method: "STRIPE",
    providerSubscriptionId: "sub-cancel",
  };
  const fake = {
    accounts: { retrieve: async () => ({ id: "acct-test" }) },
    subscriptions: {
      retrieve: async () => ({
        metadata: { sirahOrderId: order.id },
        status: stopped ? "canceled" : "active",
        cancel_at_period_end: periodEnd,
      }),
      update: async (_id: string, args: { cancel_at_period_end: boolean }) => {
        assert.equal(args.cancel_at_period_end, true);
        if (!unconfirmed) periodEnd = true;
      },
      cancel: async (
        _id: string,
        args: { invoice_now: boolean; prorate: boolean },
      ) => {
        assert.equal(args.prorate, false);
        assert.equal(args.invoice_now, false);
        stopped = true;
      },
    },
  } as unknown as Stripe;
  await cancelSirahProvider(order, "PERIOD_END", fake);
  assert.equal(periodEnd, true);
  assert.equal(stopped, false);
  periodEnd = false;
  unconfirmed = true;
  await assert.rejects(
    () => cancelSirahProvider(order, "PERIOD_END", fake),
    /not confirmed/,
  );
  await cancelSirahProvider(order, "IMMEDIATE", fake);
  assert.equal(stopped, true);
});

test("proposed upfront month-end access survives the unused-month refund and respects the original programme expiry", async () => {
  enableManual();
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - 10);
  const terms = {
    ...approvedTestTerms,
    cancellationTiming: "PERIOD_END",
    annualRefundBasis: "FULL_UNUSED_MONTHS",
    refundAccessTiming: "CURRENT_MONTH_END",
  };
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify(terms);
  const result = await create("PK", "ANNUAL");
  let order = await repriceSirah(
    result.orderId,
    result.userId,
    0,
    "PK",
    "ANNUAL",
    "BANK_TRANSFER",
  );
  order = await evidence(order, result.userId);
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: order.revision,
      action: "APPROVE",
      verifiedAmount: "32400",
      currency: "PKR",
      transactionReference: "ANNUAL-ACCESS",
      verifiedTransfer: true,
    },
    "admin:test",
  );
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { programmeStart: start, programmeEnd: addMonthsClamped(start, 12) },
  });
  let current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  const expected = addMonthsClamped(start, 1);
  await actOnSirahOrder(
    {
      orderId: order.id,
      revision: current.revision,
      action: "CANCEL",
      note: "Unused-month refund review",
    },
    "student:test",
  );
  current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.accessEndsAt?.getTime(), expected.getTime());
  assert.equal(canAccessSirah(current), true);
  await recordSirahRefund(
    order.id,
    "manual:unused-eleven",
    2970000,
    "PKR",
    "admin:test",
    "Staff-approved synthetic unused-month refund",
  );
  current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.accessEndsAt?.getTime(), expected.getTime());
  assert.equal(canAccessSirah(current, new Date(expected.getTime() - 1)), true);
  assert.equal(canAccessSirah(current, expected), false);
  assert.equal(current.refundedMinor, 2970000);
  assert.equal(current.paidMinor, 3240000);
});

test("a failure after cancellation cannot remove the remaining verified paid period", async () => {
  const { order } = await voluntaryPaypalOrder();
  const boundary = order.nextBillingAt!;
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: {
      cancelledAt: new Date(),
      accessEndsAt: boundary,
      nextBillingAt: null,
    },
  });
  await markSirahProviderFailure(order, "paypal:late-failed-attempt");
  const current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.paymentState, "PAID");
  assert.equal(current.accessEndsAt?.getTime(), boundary.getTime());
  assert.equal(canAccessSirah(current), true);
});

test("annual refund quotes reject unverified balances and unreconciled refunds", async () => {
  enableManual();
  const result = await create("PK", "ANNUAL");
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: {
      paidMinor: 3240000,
      paidCount: 1,
      paymentState: "PAID",
      programmeStart: new Date(),
    },
  });
  await assert.rejects(
    () => quoteSirahAnnualRefund(result.orderId, 0, 6, "admin:test"),
    /reconciled verified/,
  );
  await prisma.sirahPaymentEvent.create({
    data: {
      id: "verified-annual",
      orderId: result.orderId,
      provider: "BANK_TRANSFER",
      kind: "FIRST",
      currency: "PKR",
      amountMinor: 3240000,
    },
  });
  await prisma.sirahOrder.update({
    where: { id: result.orderId },
    data: { refundedMinor: 1000 },
  });
  await assert.rejects(
    () => quoteSirahAnnualRefund(result.orderId, 0, 6, "admin:test"),
    /reconciled verified/,
  );
  assert.equal(
    await prisma.sirahAudit.count({
      where: { orderId: result.orderId, action: "ANNUAL_REFUND_QUOTED" },
    }),
    0,
  );
});

test("PayPal failed-subscription recovery reuses the approved plan, verifies activation and does not impersonate payment", async () => {
  const { order, userId } = await voluntaryPaypalOrder();
  await markSirahProviderFailure(order, "paypal:recoverable-failure");
  let current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  let active = false;
  let activations = 0;
  const plan = {
    id: "P-VOLUNTARY",
    status: "ACTIVE",
    product_id: "PROD_TEST",
    quantity_supported: false,
    billing_cycles: [
      {
        tenure_type: "REGULAR",
        sequence: 1,
        total_cycles: 12,
        frequency: { interval_unit: "MONTH", interval_count: 1 },
        pricing_scheme: {
          fixed_price: { currency_code: "GBP", value: "29.99" },
        },
      },
    ],
    payment_preferences: {
      auto_bill_outstanding: false,
      payment_failure_threshold: 1,
    },
  };
  global.fetch = async (raw) => {
    const url = String(raw);
    if (url.endsWith("/oauth2/token"))
      return Response.json({ access_token: "synthetic" });
    if (url.endsWith("/activate")) {
      activations++;
      active = true;
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/P-VOLUNTARY")) return Response.json(plan);
    if (url.endsWith("/I-VOLUNTARY"))
      return Response.json({
        custom_id: order.id,
        plan_id: "P-VOLUNTARY",
        status: active ? "ACTIVE" : "SUSPENDED",
      });
    throw Error("No new subscription, capture or refund may be created");
  };
  await assert.rejects(
    () =>
      resumeSirahPaypalRenewals(
        order.id,
        "unrelated",
        current.revision,
        approvedTestTerms.version,
      ),
    /not found/,
  );
  await resumeSirahPaypalRenewals(
    order.id,
    userId,
    current.revision,
    approvedTestTerms.version,
  );
  await resumeSirahPaypalRenewals(
    order.id,
    userId,
    current.revision,
    approvedTestTerms.version,
  );
  assert.equal(activations, 1);
  current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.paymentState, "FAILED");
  assert.equal(current.paidCount, 1);
  assert.equal(current.providerSubscriptionId, "I-VOLUNTARY");
  assert.equal(await prisma.enrollment.count({ where: { userId } }), 1);
  await assert.rejects(
    () =>
      resumeSirahPaypalRenewals(
        order.id,
        userId,
        current.revision,
        "outdated-terms",
      ),
    /approved/,
  );
  // A closed monthly test must be able to exercise recovery without opening
  // public renewals or treating activation itself as verified payment.
  Object.assign(process.env, {
    PAYPAL_ENV: "live", SIRAH_LIVE_PAYMENTS_APPROVED: "true",
    SIRAH_PAYPAL_MONTHLY_COUNTRIES: "GB",
  });
  await assert.rejects(resumeSirahPaypalRenewals(order.id, userId, current.revision, approvedTestTerms.version), /approved/);
  process.env.SIRAH_CLOSED_VERIFICATION_CHECKOUTS = JSON.stringify([{
    orderId: order.id, method: "PAYPAL", plan: "MONTHLY", country: "GB", currency: "GBP",
    amountMinor: order.amountMinor, expiresAt: new Date(Date.now() + 60000).toISOString(),
  }]);
  await resumeSirahPaypalRenewals(order.id, userId, current.revision, approvedTestTerms.version);
  assert.equal(methodAvailable("PAYPAL", "GB", "GBP", "MONTHLY"), false);
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).paymentState, "FAILED");
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { programmeEnd: new Date(Date.now() - 1000) },
  });
  await assert.rejects(
    () =>
      resumeSirahPaypalRenewals(
        order.id,
        userId,
        current.revision,
        approvedTestTerms.version,
      ),
    /unchanged failed/,
  );
  assert.equal(activations, 1);
});

test("an early failed-renewal notice never shortens the already paid month", async () => {
  const { order } = await voluntaryPaypalOrder();
  const paidUntil = order.nextBillingAt!;
  await markSirahProviderFailure(order, "paypal:early-failure");
  const current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(
    current.accessEndsAt?.getTime(),
    paidUntil.getTime() + 7 * 86400000,
  );
  assert.equal(
    canAccessSirah(current, new Date(paidUntil.getTime() - 1)),
    true,
  );
});

test("live currency approval cannot activate unverified default-GBP countries or the other plan", () => {
  enableManual();
  Object.assign(process.env, {
    SIRAH_LIVE_PAYMENTS_APPROVED: "true",
    SIRAH_STRIPE_SANDBOX_VERIFIED: "true",
    SIRAH_STRIPE_SECRET_KEY: "sk_live_synthetic_not_a_credential",
    SIRAH_STRIPE_WEBHOOK_SECRET: "synthetic",
    SIRAH_STRIPE_ACCOUNT_ID: "acct_synthetic",
    SIRAH_STRIPE_ANNUAL_CURRENCIES: "GBP",
    PAYPAL_ENV: "live",
    PAYPAL_CLIENT_ID: "synthetic",
    PAYPAL_CLIENT_SECRET: "synthetic",
    SIRAH_PAYPAL_MERCHANT_ID: "MERCHANT_TEST",
    SIRAH_PAYPAL_WEBHOOK_ID: "WH_TEST",
    SIRAH_PAYPAL_ANNUAL_CURRENCIES: "GBP",
  });
  for (const provider of ["STRIPE", "PAYPAL"] as const) {
    assert.equal(methodAvailable(provider, "GB", "GBP", "ANNUAL"), false);
    process.env[`SIRAH_${provider}_ANNUAL_COUNTRIES`] = "GB";
    process.env[`SIRAH_${provider}_ANNUAL_VERIFIED_ROUTES`] = "GB:GBP";
    assert.equal(methodAvailable(provider, "GB", "GBP", "ANNUAL"), true);
    assert.equal(methodAvailable(provider, "AF", "GBP", "ANNUAL"), false);
    assert.equal(methodAvailable(provider, "GB", "GBP", "MONTHLY"), false);
    delete process.env[`SIRAH_${provider}_ANNUAL_COUNTRIES`];
    assert.equal(methodAvailable(provider, "GB", "GBP", "ANNUAL"), false);
  }
});

test("pricing withholds new receiving instructions until the selected plan and each route are approved", async () => {
  const { POST } = await import("../app/api/pricing/route");
  process.env.SIRAH_BANK_TRANSFER_VERIFIED = "true";
  process.env.SIRAH_JAZZCASH_VERIFIED = "true";
  const quote = async () => {
    const response = await POST(new Request("http://localhost/api/pricing", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ courseSlug: SIRAH_SLUG, countryCode: "PK", plan: "MONTHLY", method: null }),
    }));
    assert.equal(response.status, 200);
    return response.json();
  };
  let result = await quote();
  assert.deepEqual(result.methods, []);
  assert.deepEqual(result.manualAccounts, []);
  enableManual();
  result = await quote();
  // One receiving bank account; JazzCash is not offered beside bank transfer.
  assert.deepEqual(result.methods, ["BANK_TRANSFER"]);
  assert.deepEqual(result.manualAccounts.map((a: {account: string}) => a.account), ["SYNTHETIC-1"]);
  assert.equal(result.manualNotice, "Synthetic notice");
  assert.equal(result.pricing.amountMinor, 350000);
  process.env.SIRAH_JAZZCASH_VERIFIED = "false";
  result = await quote();
  assert.deepEqual(result.manualAccounts.map((a: {method: string}) => a.method), ["BANK_TRANSFER"]);
});

test("manual monthly receipts buy only paid months, legacy access is capped and duplicate approval cannot extend it", async () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH"] as const) {
    enableManual();
    const saved = await create();
    let order = await repriceSirah(
      saved.orderId,
      saved.userId,
      0,
      "PK",
      "MONTHLY",
      method,
    );
    order = await evidence(order, saved.userId);
    await approve(order, `first-${method}`);
    const first = await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    // New manual monthly payments follow the cohort cycle: paid to the next
    // 7th of the next calendar month, access through the 15th.
    assert.equal(first.cycleBillingDay, 7);
    assert.equal(first.cycleGraceDay, 15);
    assert.equal(
      first.cycleFirstDueAt?.getTime(),
      firstRenewalAfterPayment(first.programmeStart!, DEFAULT_SIRAH_CYCLE).getTime(),
    );
    assert.equal(first.nextBillingAt?.getTime(), first.cycleFirstDueAt?.getTime());
    const end = graceEndFor(first.cycleFirstDueAt!, DEFAULT_SIRAH_CYCLE);
    assert.equal(first.accessEndsAt?.getTime(), end.getTime());
    assert.equal(canAccessSirah(first, new Date(end.getTime() - 1)), true);
    assert.equal(canAccessSirah(first, end), false);
    assert.equal(canAccessSirah({ ...first, accessEndsAt: null }, end), false);
    await approve(order, `first-${method}`);
    assert.equal(
      (await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }))
        .paidCount,
      1,
    );
    // Exercise maintenance on a historical pre-fix row and a real next receipt.
    // (A legacy anniversary row: no cohort cycle fields.)
    const start = addMonthsClamped(new Date(), -1);
    start.setUTCDate(start.getUTCDate() - 1);
    await prisma.sirahOrder.update({
      where: { id: order.id },
      data: {
        cycleBillingDay: null,
        cycleGraceDay: null,
        cycleFirstDueAt: null,
        programmeStart: start,
        programmeEnd: addMonthsClamped(start, 12),
        accessEndsAt: null,
        nextBillingAt: addMonthsClamped(start, 1),
      },
    });
    await maintainSirahOrders();
    let current = await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    assert.equal(current.enrolmentState, "PENDING");
    assert.equal(current.paymentState, "UNPAID");
    assert.equal(canAccessSirah(current), false);
    order = await evidence(
      await publicSirahOrder(order.id, saved.userId),
      saved.userId,
    );
    await approve(order, `second-${method}`);
    current = await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    assert.equal(current.paidCount, 2);
    assert.equal(
      current.accessEndsAt?.getTime(),
      addMonthsClamped(start, 2).getTime(),
    );
    assert.equal(canAccessSirah(current), true);
    assert.equal(current.registrationId, first.registrationId);
    assert.equal(
      await prisma.sirahNotification.count({
        where: { orderId: order.id, kind: "RENEWED" },
      }),
      2,
    );
    // The next unpaid boundary pauses instead of completing the programme.
    await prisma.sirahOrder.update({
      where: { id: order.id },
      data: {
        programmeStart: addMonthsClamped(start, -1),
        accessEndsAt: addMonthsClamped(start, 1),
        nextBillingAt: addMonthsClamped(start, 1),
      },
    });
    await maintainSirahOrders();
    current = await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    assert.equal(current.enrolmentState, "PENDING");
    assert.equal(current.paymentState, "UNPAID");
  }
});

test("manual monthly on the cohort cycle: due keeps access through grace, then pauses, and a receipt restores it", async (t) => {
  // Billing and grace days are chosen around today (Pakistan) so the sweep's
  // real clock sits between the due date and the grace end.
  const today = Number(new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "Asia/Karachi" }).format(new Date()));
  if (today > 27) return t.skip("needs a later grace day in the current month");
  enableManual();
  const saved = await create();
  let order = await repriceSirah(saved.orderId, saved.userId, 0, "PK", "MONTHLY", "BANK_TRANSFER");
  order = await evidence(order, saved.userId);
  await approve(order, "cycle-first");
  const cycle = { billingDay: today, graceDay: today + 1 };
  const due = dueInMonthOf(new Date(), cycle);
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: {
      cycleBillingDay: cycle.billingDay,
      cycleGraceDay: cycle.graceDay,
      cycleFirstDueAt: due,
      nextBillingAt: due,
      accessEndsAt: graceEndFor(due, cycle),
    },
  });
  await maintainSirahOrders();
  let current = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(current.enrolmentState, "ACTIVE", "inside grace: still active");
  assert.equal(current.paymentState, "UNPAID");
  assert.equal(current.accessEndsAt?.getTime(), graceEndFor(due, cycle).getTime());
  assert.equal(canAccessSirah(current), true);
  assert.ok((await prisma.sirahNotification.count({ where: { orderId: order.id, kind: "RENEWAL_DUE" } })) >= 1);
  // Grace over: the next sweep pauses access.
  await prisma.sirahOrder.update({ where: { id: order.id }, data: { accessEndsAt: new Date(Date.now() - 1000) } });
  await maintainSirahOrders();
  current = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(current.enrolmentState, "PENDING");
  assert.equal(canAccessSirah(current), false);
  // Paying restores access to the next billing day, plus its grace.
  order = await evidence(await publicSirahOrder(order.id, saved.userId), saved.userId);
  await approve(order, "cycle-second");
  current = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  const next = addCycles(due, 1, cycle);
  assert.equal(current.paidCount, 2);
  assert.equal(current.enrolmentState, "ACTIVE");
  assert.equal(current.paymentState, "PAID");
  assert.equal(current.nextBillingAt?.getTime(), next.getTime());
  assert.equal(current.accessEndsAt?.getTime(), graceEndFor(next, cycle).getTime());
  assert.equal(canAccessSirah(current), true);
  const view = await publicSirahOrder(order.id, saved.userId);
  assert.deepEqual(view.renewalCycle, cycle);
});

test("manual monthly early payment: the next cycle's receipt before it is due, once, then approval moves the cycle on", async (t) => {
  // The next due date is set three days ahead (inside EARLY_PAY_WINDOW_DAYS),
  // on a cycle whose billing day is that date in Pakistan.
  const ahead = new Date(Date.now() + 3 * 86_400_000);
  const billingDay = Number(new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "Asia/Karachi" }).format(ahead));
  if (billingDay > 27) return t.skip("needs a later grace day in the due month");
  enableManual();
  const saved = await create();
  let order = await repriceSirah(saved.orderId, saved.userId, 0, "PK", "MONTHLY", "BANK_TRANSFER");
  order = await evidence(order, saved.userId);
  await approve(order, "early-first");
  const cycle = { billingDay, graceDay: billingDay + 1 };
  const due = dueInMonthOf(ahead, cycle);
  const accessEndsAt = graceEndFor(due, cycle);
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { cycleBillingDay: cycle.billingDay, cycleGraceDay: cycle.graceDay, cycleFirstDueAt: due, nextBillingAt: due, accessEndsAt },
  });
  const receiptPng = (background: string) =>
    sharp({ create: { width: 2, height: 2, channels: 3, background } }).png().toBuffer();
  const early = async (cycleDueAt: string, background: string) => {
    const live = await publicSirahOrder(order.id, saved.userId);
    return submitSirahEvidence(
      order.id,
      saved.userId,
      {
        revision: live.revision,
        method: "BANK_TRANSFER",
        route: "UPLOAD",
        payerName: "Synthetic Payer",
        transactionReference: `early-${background}`,
        cycleDueAt,
      },
      { data: await receiptPng(background), name: "receipt.png" },
      String(live.terms?.version || approvedTestTerms.version),
    );
  };
  const rejectsWith = async (work: Promise<unknown>, status: number) =>
    assert.rejects(work, (error: unknown) => error instanceof SirahError && error.status === status);
  const before = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(before.paymentState, "PAID");
  assert.equal(before.paidCount, 1);

  // A stale or different cycle date is refused; nothing changes.
  await rejectsWith(early(new Date(due.getTime() + 86_400_000).toISOString(), "#010101"), 409);
  // The receipt already on the order (first month's) cannot pay this one.
  await rejectsWith(early(due.toISOString(), "#fff"), 409);
  // A provider subscription means the month renews by itself: no manual payment.
  await prisma.sirahOrder.update({ where: { id: order.id }, data: { providerSubscriptionId: "sub_synthetic_early" } });
  await rejectsWith(early(due.toISOString(), "#020202"), 400);
  await prisma.sirahOrder.update({ where: { id: order.id }, data: { providerSubscriptionId: null } });
  let current = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(current.paymentState, "PAID");
  assert.equal(await prisma.sirahReceipt.count({ where: { orderId: order.id } }), 1);

  // Two concurrent submissions for the same cycle: exactly one is taken.
  const both = await Promise.allSettled([early(due.toISOString(), "#030303"), early(due.toISOString(), "#040404")]);
  assert.equal(both.filter((item) => item.status === "fulfilled").length, 1);
  const lost = both.find((item) => item.status === "rejected") as PromiseRejectedResult;
  assert.ok(lost.reason instanceof SirahError && lost.reason.status === 409);
  // And a later one, once it is under review.
  await rejectsWith(early(due.toISOString(), "#050505"), 409);
  current = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(current.paymentState, "AWAITING_REVIEW");
  assert.equal(current.enrolmentState, "ACTIVE", "access state untouched");
  assert.equal(current.accessEndsAt?.getTime(), accessEndsAt.getTime(), "access end untouched");
  assert.equal(current.paidCount, 1);
  assert.equal(await prisma.sirahReceipt.count({ where: { orderId: order.id } }), 2);
  const audit = await prisma.sirahAudit.findFirst({
    where: { orderId: order.id, action: "EVIDENCE_SUBMITTED" },
    orderBy: { createdAt: "desc" },
  });
  assert.equal((audit?.detail as { early?: boolean })?.early, true);
  assert.equal((audit?.detail as { cycleDueAt?: string })?.cycleDueAt, due.toISOString());

  // A maintenance sweep leaves a receipt under review alone.
  await maintainSirahOrders();
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).paymentState, "AWAITING_REVIEW");

  // Approval counts it as the next month: paid count and due date move on.
  await approve(await publicSirahOrder(order.id, saved.userId), "early-second");
  current = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  const next = addCycles(due, 1, cycle);
  assert.equal(current.paymentState, "PAID");
  assert.equal(current.enrolmentState, "ACTIVE");
  assert.equal(current.paidCount, 2);
  assert.equal(current.nextBillingAt?.getTime(), next.getTime());
  assert.equal(current.accessEndsAt?.getTime(), graceEndFor(next, cycle).getTime());
  // The month after is not inside the window yet: nothing more is accepted.
  await rejectsWith(early(next.toISOString(), "#060606"), 400);
});

test("renewal sweep: no payment-due notice for a cycle already paid early and in review; an ordinary due order still gets one", async (t) => {
  // Due today (Pakistan midnight, already passed), still PAID: the sweep has
  // not run yet, so an early receipt for this cycle is accepted.
  const today = Number(new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "Asia/Karachi" }).format(new Date()));
  if (today > 27) return t.skip("needs a later grace day in the current month");
  enableManual();
  const cycle = { billingDay: today, graceDay: today + 1 };
  const due = dueInMonthOf(new Date(), cycle);
  const paidOnCycle = async (reference: string) => {
    const saved = await create();
    let order = await repriceSirah(saved.orderId, saved.userId, 0, "PK", "MONTHLY", "BANK_TRANSFER");
    order = await evidence(order, saved.userId);
    await approve(order, reference);
    await prisma.sirahOrder.update({
      where: { id: order.id },
      data: { cycleBillingDay: cycle.billingDay, cycleGraceDay: cycle.graceDay, cycleFirstDueAt: due, nextBillingAt: due, accessEndsAt: graceEndFor(due, cycle) },
    });
    return { saved, orderId: order.id };
  };
  const paidEarly = await paidOnCycle("sweep-early-first");
  const ordinary = await paidOnCycle("sweep-ordinary-first");
  const live = await publicSirahOrder(paidEarly.orderId, paidEarly.saved.userId);
  await submitSirahEvidence(
    paidEarly.orderId,
    paidEarly.saved.userId,
    {
      revision: live.revision,
      method: "BANK_TRANSFER",
      route: "UPLOAD",
      payerName: "Synthetic Payer",
      transactionReference: "sweep-early-second",
      cycleDueAt: due.toISOString(),
    },
    { data: await sharp({ create: { width: 2, height: 2, channels: 3, background: "#070707" } }).png().toBuffer(), name: "receipt.png" },
    String(live.terms?.version || approvedTestTerms.version),
  );
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: paidEarly.orderId } })).paymentState, "AWAITING_REVIEW");

  await maintainSirahOrders();

  const early = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: paidEarly.orderId } });
  assert.equal(early.paymentState, "AWAITING_REVIEW", "the receipt stays in review");
  assert.equal(early.enrolmentState, "ACTIVE");
  assert.equal(await prisma.sirahNotification.count({ where: { orderId: paidEarly.orderId, kind: "RENEWAL_DUE" } }), 0);
  const plain = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: ordinary.orderId } });
  assert.equal(plain.paymentState, "UNPAID", "an ordinary due order is marked due as before");
  assert.ok((await prisma.sirahNotification.count({ where: { orderId: ordinary.orderId, kind: "RENEWAL_DUE" } })) >= 1);
});

/* ---------- Flat agreed monthly students pay their own amount in the LMS ---------- */

// Pakistan calendar month now, and the month before it.
function pkMonths() {
  const local = new Date(Date.now() + 5 * 3600 * 1000);
  const y = local.getUTCFullYear(), m = local.getUTCMonth();
  return { current: { y, m }, previous: { y: m === 0 ? y - 1 : y, m: m === 0 ? 11 : m - 1 } };
}
const isoDay = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
type ManualMonthly = "BANK_TRANSFER" | "JAZZCASH" | "EASYPAISA";
const ledgerMethodOf = (method: string) => (method === "BANK_TRANSFER" ? "BANK" : method);
async function addMonthlyStudent(amount = "3500", method: ManualMonthly | "CASH" = "BANK_TRANSFER", paymentDate = isoDay(pkMonths().previous.y, pkMonths().previous.m, 5)) {
  enableManual();
  const created = await createAdminPaidRegistration(
    { fullName: "Synthetic Added Student", email: `added-${randomUUID()}@example.test`, phone: "0300 1234567", country: "PK", cohort: SIRAH_BATCH, plan: "MONTHLY", amount, method, paymentDate, scope: randomUUID() },
    "admin:test",
  );
  return prisma.sirahOrder.findUniqueOrThrow({ where: { id: created.id } });
}
/** Group A, as staff added them before this change: a ledger plan from the
 * payment date, no locked terms, and the cohort cycle started from the day the
 * payment was entered rather than paid. `months` 2 also records the following
 * month in the ledger, as staff did by hand. */
async function legacyStudent(months: 1 | 2, amount = "3500", method: ManualMonthly = "BANK_TRANSFER") {
  const order = await addMonthlyStudent(amount, method);
  const firstPaid = (await prisma.sirahLedgerPayment.findFirstOrThrow({ where: { orderId: order.id } })).receivedAt;
  const cycle = { billingDay: order.cycleBillingDay!, graceDay: order.cycleGraceDay! };
  const entered = startCycle(new Date(), cycle);
  const enteredState = afterCyclePayment(entered, 1)!;
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { terms: Prisma.DbNull, cycleFirstDueAt: entered.cycleFirstDueAt, programmeEnd: entered.programmeEnd, nextBillingAt: enteredState.nextBillingAt, accessEndsAt: enteredState.graceEnd },
  });
  await serializable(async (tx) => {
    await savePaymentPlan(tx, order.id, "PKR", { monthly: amount, arrearsPart: "0", billingDay: firstPaid.getUTCDate(), firstDue: firstPaid.toISOString().slice(0, 10), openingArrears: "0", changeAt: "" });
    if (months === 2) {
      const periods = (await freezePeriods(tx, order.id))!.periods;
      const { current } = pkMonths();
      await tx.sirahLedgerPayment.create({
        data: { orderId: order.id, periodId: periods[1].id, amountMinor: Number(amount) * 100, currency: "PKR", method: ledgerMethodOf(method), receivedAt: new Date(Date.UTC(current.y, current.m, 1) - 5 * 3600 * 1000), createdBy: "admin:test" },
      });
    }
  });
  return { order: await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }), firstPaid, cycle };
}
/** Group B: self-registered at the catalogue fee, then approved from a plan at
 * an agreed lower amount. Nothing is counted on the order yet (paidCount 0,
 * no payment event, no legacy registration); the months are ledger rows. */
async function planActivatedStudent(amount: string, method: ManualMonthly = "JAZZCASH") {
  const order = await addMonthlyStudent("3500", method);
  const registrationId = order.registrationId;
  await prisma.sirahPaymentEvent.deleteMany({ where: { orderId: order.id } });
  await prisma.sirahLedgerPayment.deleteMany({ where: { orderId: order.id } });
  await prisma.sirahOrder.update({
    where: { id: order.id },
    data: { paidCount: 0, paidMinor: 0, registrationId: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null, nextBillingAt: null, accessEndsAt: null, pricingVersion: "sirah-2026-v1" },
  });
  if (registrationId) await prisma.registration.delete({ where: { id: registrationId } });
  const { previous, current } = pkMonths();
  const firstPaid = new Date(`${isoDay(previous.y, previous.m, 5)}T12:00:00.000Z`);
  await serializable(async (tx) => {
    await savePaymentPlan(tx, order.id, "PKR", { monthly: amount, arrearsPart: "0", billingDay: 5, firstDue: isoDay(previous.y, previous.m, 5), openingArrears: "0", changeAt: "" });
    const periods = (await freezePeriods(tx, order.id))!.periods;
    for (const [index, receivedAt] of [firstPaid, new Date(Date.UTC(current.y, current.m, 1) - 5 * 3600 * 1000)].entries())
      await tx.sirahLedgerPayment.create({ data: { orderId: order.id, periodId: periods[index].id, amountMinor: Number(amount) * 100, currency: "PKR", method: ledgerMethodOf(method), receivedAt, createdBy: "admin:test" } });
  });
  await prisma.sirahAudit.create({ data: { orderId: order.id, actor: "admin:test", action: PLAN_ACTIVATION_ACTION, detail: { synthetic: true } } });
  return { order: await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }), firstPaid };
}
const orderDates = (order: { amountMinor: number; totalMinor: number; paidCount: number; nextBillingAt: Date | null; cycleFirstDueAt: Date | null; accessEndsAt: Date | null; paidMinor: number }) =>
  ({ amountMinor: order.amountMinor, totalMinor: order.totalMinor, paidCount: order.paidCount, paidMinor: order.paidMinor, nextBillingAt: order.nextBillingAt?.toISOString(), cycleFirstDueAt: order.cycleFirstDueAt?.toISOString(), accessEndsAt: order.accessEndsAt?.toISOString() });
/** The card's date, the stored date and the date early payment would pin, for one order. */
async function cardDates(orderId: string, now = new Date()) {
  const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: orderId }, include: { paymentPlan: { select: { id: true } } } });
  const cycle = { cycleBillingDay: order.cycleBillingDay, cycleGraceDay: order.cycleGraceDay, cycleFirstDueAt: order.cycleFirstDueAt };
  const shown = shownDueDate({ plan: order.plan, paidCount: order.paidCount, cancelled: !!order.cancelledAt, nextBillingAt: order.nextBillingAt, cycle });
  const card = currentCycle(
    {
      id: order.id, plan: order.plan, method: order.method, paymentState: order.paymentState, enrolmentState: order.enrolmentState, paidCount: order.paidCount,
      cancelled: !!order.cancelledAt, hasBillingProfile: !!order.providerSubscriptionId, hasTerms: order.terms !== null, amountMinor: order.amountMinor, currency: order.currency,
      nextDueAt: shown, accessEndsAt: order.accessEndsAt, cycle,
      early: {
        hasPaymentPlan: !!order.paymentPlan, refundedMinor: order.refundedMinor, archived: !!order.archivedAt,
        ...(await readFlatAgreedFacts(prisma, order)), nextBillingAt: order.nextBillingAt, programmeEnd: order.programmeEnd,
      },
    },
    now,
  );
  return { stored: order.nextBillingAt?.toISOString(), shown: shown?.toISOString(), card };
}
/** Move a student's cycle so the next due date sits inside the early-payment
 * window today (as if the calendar had moved on), keeping it on its cycle. */
async function bringDueIntoWindow(orderId: string) {
  const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: orderId } });
  const cycle = { billingDay: order.cycleBillingDay!, graceDay: order.cycleGraceDay! };
  let due = dueInMonthOf(new Date(), cycle);
  if (due.getTime() > Date.now() + EARLY_PAY_WINDOW_DAYS * 86_400_000) due = addCycles(due, -1, cycle);
  const firstDue = addCycles(due, -(order.paidCount - 1), cycle);
  await prisma.sirahOrder.update({ where: { id: orderId }, data: { cycleFirstDueAt: firstDue, nextBillingAt: due, accessEndsAt: graceEndFor(due, cycle) } });
  return due;
}
async function payEarly(orderId: string, cycleDueAt: string, background: string) {
  const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: orderId } });
  const live = await publicSirahOrder(orderId, order.userId);
  return submitSirahEvidence(
    orderId,
    order.userId,
    { revision: live.revision, method: order.method as ManualMonthly, route: "UPLOAD", payerName: "Synthetic Payer", transactionReference: `in-app-${background}`, cycleDueAt },
    { data: await sharp({ create: { width: 2, height: 2, channels: 3, background } }).png().toBuffer(), name: "receipt.png" },
    String((order.terms as { version?: string } | null)?.version || ""),
  );
}
const revenueOf = async (orderId: string) => {
  const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: orderId }, include: { events: true, ledgerPayments: true } });
  const money = sirahOrderReceivedMoney(order.events, order.ledgerPayments);
  return { received: money.received.reduce((sum, item) => sum + item.amountMinor, 0), ambiguous: money.ambiguous.reduce((sum, item) => sum + item.amountMinor, 0) };
};

test("admin add: JazzCash 2,000 and EasyPaisa 2,250 have no plan, their own amount, locked terms and a cycle from the payment date; cash keeps its plan", async () => {
  for (const [method, amount, minor] of [["JAZZCASH", "2000", 200000], ["EASYPAISA", "2250", 225000], ["BANK_TRANSFER", "3500", 350000]] as const) {
    const order = await addMonthlyStudent(amount, method);
    const ledger = await prisma.sirahLedgerPayment.findMany({ where: { orderId: order.id } });
    assert.equal(await prisma.sirahPaymentPlan.count({ where: { orderId: order.id } }), 0, method);
    assert.equal(order.amountMinor, minor);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].periodId, null);
    assert.equal((order.terms as { version?: string } | null)?.version, approvedTestTerms.version);
    const expected = startCycle(ledger[0].receivedAt, DEFAULT_SIRAH_CYCLE);
    assert.equal(order.paidCount, 1);
    assert.equal(order.cycleFirstDueAt?.toISOString(), expected.cycleFirstDueAt.toISOString(), method);
    assert.equal(order.nextBillingAt?.toISOString(), expected.cycleFirstDueAt.toISOString());
    assert.ok(order.accessEndsAt, `${method}: access ends after the grace day`);
    const dates = await cardDates(order.id);
    assert.equal(dates.shown, dates.stored, "card and stored date agree");
    const view = await publicSirahOrder(order.id, order.userId);
    assert.equal(view.manualEvidenceAllowed, true, "the receipt form is available in the LMS");
    assert.equal(view.amountMinor, minor, "the LMS asks for the agreed amount");
  }
  const cash = await addMonthlyStudent("1500", "CASH");
  assert.equal(await prisma.sirahPaymentPlan.count({ where: { orderId: cash.id } }), 1);
  assert.equal(cash.terms, null);
});

test("JazzCash 2,000 and EasyPaisa 2,250 pay their own amount in the LMS: approved once, no ledger row, revenue once; 3,500 is refused", async () => {
  for (const [method, amount, minor] of [["JAZZCASH", "2000", 200000], ["EASYPAISA", "2250", 225000]] as const) {
    const order = await addMonthlyStudent(amount, method);
    const due = await bringDueIntoWindow(order.id);
    const before = await cardDates(order.id);
    assert.equal(before.shown, due.toISOString());
    assert.equal(before.stored, due.toISOString());
    assert.ok(before.card?.state === "PAID" && before.card.earlyPay?.upcomingDueAt === due.toISOString(), `${method}: card, stored and early-pay date are one instant`);
    await payEarly(order.id, due.toISOString(), method === "JAZZCASH" ? "#212121" : "#222222");
    // The catalogue fee is not this student's amount: refused, nothing recorded.
    const review = await publicSirahOrder(order.id, order.userId);
    await assert.rejects(
      actOnSirahOrder({ orderId: order.id, revision: review.revision, action: "APPROVE", verifiedAmount: "3500", currency: "PKR", transactionReference: `catalogue-${method}`, verifiedTransfer: true }, "admin:test-a"),
      /does not match the locked order/,
    );
    assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).paidCount, 1);
    await approve(review, `agreed-${method}`);
    const after = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
    const cycle = { billingDay: after.cycleBillingDay!, graceDay: after.cycleGraceDay! };
    assert.equal(after.paymentState, "PAID");
    assert.equal(after.paidCount, 2);
    assert.equal(after.paidMinor, minor * 2);
    assert.equal(after.nextBillingAt?.toISOString(), addCycles(due, 1, cycle).toISOString());
    assert.equal(await prisma.sirahLedgerPayment.count({ where: { orderId: order.id } }), 1, "no ledger row for an in-app payment");
    const renewal = await prisma.sirahPaymentEvent.findMany({ where: { orderId: order.id, kind: "RENEWAL" } });
    assert.deepEqual(renewal.map((event) => [event.amountMinor, event.provider]), [[minor, method]]);
    assert.deepEqual(await revenueOf(order.id), { received: minor * 2, ambiguous: 0 });
    const dates = await cardDates(order.id);
    assert.equal(dates.shown, dates.stored);
  }
});

test("migration: dry run changes nothing; apply moves groups A and B at their agreed amounts, leaves staff-managed plans; idempotent and reversible", async () => {
  const novOnly = await legacyStudent(1);
  const novDec = await legacyStudent(2, "3000", "EASYPAISA");
  const groupB = await planActivatedStudent("2000");
  const arrears = await addMonthlyStudent("1500", "CASH");
  await prisma.sirahOrder.update({ where: { id: arrears.id }, data: { method: "BANK_TRANSFER" } });
  await prisma.sirahPaymentPlan.update({ where: { orderId: arrears.id }, data: { arrearsPartMinor: 50000, openingArrearsMinor: 100000 } });
  const sponsored = await legacyStudent(1);
  await prisma.sponsorLink.create({ data: { sponsorUserId: `sponsor-${randomUUID()}`, studentUserId: sponsored.order.userId, createdBy: "admin:test" } });
  const ids = [novOnly.order.id, novDec.order.id, groupB.order.id, arrears.id, sponsored.order.id];
  const snapshot = async () => JSON.stringify(await prisma.sirahOrder.findMany({ where: { id: { in: ids } }, orderBy: { id: "asc" }, include: { paymentPlan: { include: { periods: true } }, ledgerPayments: true, events: true } }));
  const untouched = await snapshot();

  const dry = await migrateStandardMonthlyPlans({ orderIds: ids });
  assert.deepEqual(dry.counts, { flat: 3, staffManaged: 2, needsReview: 0, skipped: 0, applied: 0 });
  assert.deepEqual(dry.flatByGroup, { A: 2, B: 1 });
  assert.deepEqual(dry.flatByMethod, { BANK_TRANSFER: 1, EASYPAISA: 1, JAZZCASH: 1 });
  assert.deepEqual(dry.agreedPerCurrency, { PKR: 350000 + 300000 + 200000 });
  assert.equal(await snapshot(), untouched, "a dry run writes nothing");
  const dryB = dry.rows.find((row) => row.orderId === groupB.order.id)!;
  assert.equal(dryB.agreedMinor, 200000);
  assert.equal(dryB.agreedSource, "plan");
  assert.equal(dryB.before.amountMinor, 350000);
  assert.equal(dryB.after?.amountMinor, 200000);

  const applied = await migrateStandardMonthlyPlans({ apply: true, orderIds: ids });
  assert.equal(applied.counts.applied, 3);
  for (const id of [novDec.order.id, groupB.order.id])
    assert.deepEqual(applied.rows.find((row) => row.orderId === id)!.after, dry.rows.find((row) => row.orderId === id)!.after, "apply does what the dry run showed");

  // Group A, one month: due one cycle after the payment date, whatever day it was entered.
  const firstDue = startCycle(novOnly.firstPaid, novOnly.cycle).cycleFirstDueAt;
  const one = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: novOnly.order.id } });
  assert.equal(one.paidCount, 1);
  assert.equal(one.amountMinor, 350000);
  assert.equal(one.nextBillingAt?.toISOString(), firstDue.toISOString());
  assert.equal(one.accessEndsAt?.toISOString(), graceEndFor(firstDue, novOnly.cycle).toISOString());
  assert.equal((one.terms as { version?: string } | null)?.version, approvedTestTerms.version);
  assert.equal(await prisma.sirahPaymentPlan.count({ where: { orderId: one.id } }), 0);
  assert.equal(await prisma.sirahLedgerPayment.count({ where: { orderId: one.id, periodId: null } }), 1, "ledger row kept, unlinked");
  assert.equal(await prisma.sirahAudit.count({ where: { orderId: one.id, action: STANDARD_PLAN_RETIRED_ACTION } }), 1);

  // Group A, EasyPaisa at 3,000 for two months: both counted at 3,000, due one cycle later.
  const two = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: novDec.order.id } });
  const secondRow = (await prisma.sirahLedgerPayment.findMany({ where: { orderId: two.id }, orderBy: { receivedAt: "asc" } }))[1];
  const twoFirstDue = startCycle(novDec.firstPaid, novDec.cycle).cycleFirstDueAt;
  assert.equal(two.paidCount, 2);
  assert.equal(two.paidMinor, 600000);
  assert.equal(two.amountMinor, 300000);
  assert.equal(two.nextBillingAt?.toISOString(), addCycles(twoFirstDue, 1, novDec.cycle).toISOString());
  assert.equal(await prisma.sirahPaymentEvent.count({ where: { id: ledgerCatchUpEventId(secondRow.id), orderId: two.id, kind: "RENEWAL" } }), 1);
  assert.deepEqual(await revenueOf(two.id), { received: 600000, ambiguous: 0 });

  // Group B at 2,000 for two months: amount from the plan, both months counted, on the cohort cycle.
  const b = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: groupB.order.id } });
  const bFirstDue = startCycle(groupB.firstPaid, DEFAULT_SIRAH_CYCLE).cycleFirstDueAt;
  assert.equal(b.amountMinor, 200000);
  assert.equal(b.totalMinor, 2400000);
  assert.equal(b.paidCount, 2);
  assert.equal(b.paidMinor, 400000);
  assert.equal(b.cycleBillingDay, DEFAULT_SIRAH_CYCLE.billingDay);
  assert.equal(b.cycleFirstDueAt?.toISOString(), bFirstDue.toISOString());
  assert.equal(b.nextBillingAt?.toISOString(), addCycles(bFirstDue, 1, DEFAULT_SIRAH_CYCLE).toISOString());
  assert.equal(await prisma.sirahPaymentEvent.count({ where: { orderId: b.id } }), 2);
  assert.deepEqual(await revenueOf(b.id), { received: 400000, ambiguous: 0 });

  // The card shows exactly the stored date.
  for (const id of [one.id, two.id, b.id]) {
    const dates = await cardDates(id);
    assert.equal(dates.shown, dates.stored);
  }

  // Staff-managed arrangements are left exactly as they were.
  for (const id of [arrears.id, sponsored.order.id]) {
    assert.equal(await prisma.sirahPaymentPlan.count({ where: { orderId: id } }), 1);
    assert.equal(await prisma.sirahAudit.count({ where: { orderId: id, action: STANDARD_PLAN_RETIRED_ACTION } }), 0);
  }
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: sponsored.order.id } })).paidCount, 1);

  // Idempotent: nothing left to move, nothing counted twice.
  const events = await prisma.sirahPaymentEvent.count();
  const again = await migrateStandardMonthlyPlans({ apply: true, orderIds: ids });
  assert.equal(again.counts.applied, 0);
  assert.equal(again.counts.flat, 0);
  assert.equal(await prisma.sirahPaymentEvent.count(), events);

  // Reversible: the plan, periods, links, amount, dates and counts come back...
  for (const [id, original] of [[two.id, novDec.order], [b.id, groupB.order]] as const) {
    const migrated = orderDates(await prisma.sirahOrder.findUniqueOrThrow({ where: { id } }));
    await restoreStandardPlan(id);
    const restored = await prisma.sirahOrder.findUniqueOrThrow({ where: { id }, include: { paymentPlan: { include: { periods: true } }, ledgerPayments: true } });
    assert.deepEqual(orderDates(restored), orderDates(original));
    assert.equal(restored.paymentPlan?.periods.length, 2);
    assert.ok(restored.ledgerPayments.every((payment) => payment.periodId));
    assert.equal(await prisma.sirahPaymentEvent.count({ where: { orderId: id, id: { startsWith: "admin-paid:ledger:" } } }), 0);
    // ...and migrating it again lands in the same place.
    await migrateStandardMonthlyPlans({ apply: true, orderIds: [id] });
    assert.deepEqual(orderDates(await prisma.sirahOrder.findUniqueOrThrow({ where: { id } })), migrated);
  }
  // Group B's restore also removed the legacy registration its first count wrote.
  await restoreStandardPlan(b.id);
  const restoredB = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: b.id } });
  assert.equal(restoredB.registrationId, null);
  assert.equal(restoredB.amountMinor, 350000);
});

test("a migrated student pays their agreed amount in the LMS and approval moves them on exactly once, with no new ledger row", async () => {
  const { order } = await planActivatedStudent("2000");
  await migrateStandardMonthlyPlans({ apply: true, orderIds: [order.id] });
  const due = await bringDueIntoWindow(order.id);
  const before = await cardDates(order.id);
  assert.equal(before.shown, due.toISOString());
  assert.equal(before.stored, due.toISOString());
  assert.ok(before.card?.state === "PAID" && before.card.earlyPay?.upcomingDueAt === due.toISOString(), "card, stored date and early-pay date are one instant");

  await assert.rejects(payEarly(order.id, addCycles(due, 1, DEFAULT_SIRAH_CYCLE).toISOString(), "#101010"), (error: unknown) => error instanceof SirahError && error.status === 409);
  await payEarly(order.id, due.toISOString(), "#111111");
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).paymentState, "AWAITING_REVIEW");

  const review = await publicSirahOrder(order.id, order.userId);
  assert.equal(review.amountMinor, 200000, "approval is at the agreed amount");
  await approve(review, "migrated-in-app");
  const after = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  const cycle = { billingDay: after.cycleBillingDay!, graceDay: after.cycleGraceDay! };
  assert.equal(after.paymentState, "PAID");
  assert.equal(after.paidCount, 3);
  assert.equal(after.nextBillingAt?.toISOString(), addCycles(due, 1, cycle).toISOString());
  assert.equal(await prisma.sirahLedgerPayment.count({ where: { orderId: order.id } }), 2, "no ledger row for an in-app payment");
  assert.deepEqual(await revenueOf(order.id), { received: 600000, ambiguous: 0 });
  const dates = await cardDates(order.id);
  assert.equal(dates.shown, dates.stored);
  // The same submission cannot be approved twice.
  await assert.rejects(approve(await publicSirahOrder(order.id, order.userId), "migrated-in-app-2"));
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).paidCount, 3);
});

test("staff-managed monthly students are refused the in-app payment and left unchanged", async () => {
  // Arrears keep a ledger plan; a receipt for the order's own date, not a plan month, is refused.
  const arrears = await legacyStudent(1, "2000");
  await prisma.sirahPaymentPlan.update({ where: { orderId: arrears.order.id }, data: { arrearsPartMinor: 50000 } });
  await prisma.sirahOrder.update({ where: { id: arrears.order.id }, data: { terms: jsonValue(approvedTestTerms) } });
  const arrearsDue = await bringDueIntoWindow(arrears.order.id);
  await assert.rejects(payEarly(arrears.order.id, arrearsDue.toISOString(), "#121212"), (error: unknown) => error instanceof SirahError && error.status === 409);
  // A flat amount with an active sponsor, or on a scholarship, stays with staff too.
  const sponsored = await addMonthlyStudent("2000", "JAZZCASH");
  await prisma.sponsorLink.create({ data: { sponsorUserId: `sponsor-${randomUUID()}`, studentUserId: sponsored.userId, createdBy: "admin:test" } });
  const scholarship = await addMonthlyStudent("1000", "EASYPAISA");
  await prisma.sirahOrder.update({ where: { id: scholarship.id }, data: { pricingVersion: "scholarship-application-v1" } });
  for (const [order, colour] of [[sponsored, "#131313"], [scholarship, "#141414"]] as const) {
    const due = await bringDueIntoWindow(order.id);
    const card = (await cardDates(order.id)).card;
    assert.ok(card?.state === "PAID" && card.earlyPay === null, "no early payment offered");
    await assert.rejects(payEarly(order.id, due.toISOString(), colour), (error: unknown) => error instanceof SirahError && error.status === 400);
  }
  for (const id of [arrears.order.id, sponsored.id, scholarship.id]) {
    const order = await prisma.sirahOrder.findUniqueOrThrow({ where: { id } });
    assert.equal(order.paymentState, "PAID");
    assert.equal(order.paidCount, 1);
    assert.equal(await prisma.sirahReceipt.count({ where: { orderId: id } }), 0);
  }
});

test("a payment-plan student's receipt is recorded once against its plan month, even when approved twice at the same moment", async () => {
  const { order } = await legacyStudent(1, "2000", "JAZZCASH");
  // Their first plan month is owed: its payment is not on record.
  await prisma.sirahLedgerPayment.deleteMany({ where: { orderId: order.id } });
  const month = await planMonthToPay(prisma, order, new Date());
  assert.equal(month?.dueMinor, 200000);
  await payEarly(order.id, month!.dueAt.toISOString(), "#151515");
  const waiting = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(waiting.paymentState, "AWAITING_REVIEW");
  const approval = () => actOnSirahOrder({ orderId: order.id, revision: waiting.revision, action: "APPROVE", verifiedTransfer: true }, "admin:test");
  const results = await Promise.allSettled([approval(), approval()]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const payments = await prisma.sirahLedgerPayment.findMany({ where: { orderId: order.id }, include: { period: true } });
  assert.deepEqual(payments.map((payment) => [payment.amountMinor, payment.method, payment.period?.periodMonth]), [[200000, "JAZZCASH", month!.periodMonth]]);
  const after = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.deepEqual([after.paymentState, after.enrolmentState, after.paidCount], ["PAID", "ACTIVE", 1]);
});

test("manual annual entitlement and cancelled manual monthly dates survive later confirmations", async () => {
  enableManual();
  const saved = await create("PK", "ANNUAL");
  let annual = await repriceSirah(
    saved.orderId,
    saved.userId,
    0,
    "PK",
    "ANNUAL",
    "BANK_TRANSFER",
  );
  annual = await evidence(annual, saved.userId);
  await approve(annual, "annual-only");
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: annual.id },
  });
  assert.equal(paid.accessEndsAt, null);
  assert.equal(
    canAccessSirah(paid, addMonthsClamped(paid.programmeStart!, 11)),
    true,
  );
  const monthly = await manualOrder();
  const proof = await evidence(monthly.order, monthly.userId);
  await approve(proof, "monthly-cancel");
  const original = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: proof.id },
  });
  await prisma.sirahOrder.update({
    where: { id: proof.id },
    data: { cancelledAt: new Date(), enrolmentState: "CANCELLED" },
  });
  await confirmSirahPayment({
    orderId: proof.id,
    eventId: "manual:late-after-cancel",
    provider: "BANK_TRANSFER",
    amountMinor: original.amountMinor,
    currency: original.currency,
    actor: "admin:test",
  });
  const cancelled = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: proof.id },
  });
  assert.equal(
    cancelled.accessEndsAt?.getTime(),
    original.accessEndsAt?.getTime(),
  );
  assert.equal(canAccessSirah(cancelled), false);
});

test("upfront route verification is independent of monthly, provider, country and currency", () => {
  enableManual();
  Object.assign(process.env, {
    SIRAH_LIVE_PAYMENTS_APPROVED: "true",
    SIRAH_STRIPE_SANDBOX_VERIFIED: "false",
    SIRAH_STRIPE_SECRET_KEY: "sk_live_synthetic",
    SIRAH_STRIPE_ACCOUNT_ID: "acct_test",
    SIRAH_STRIPE_WEBHOOK_SECRET: "synthetic",
    SIRAH_STRIPE_ANNUAL_COUNTRIES: "GB,US",
    SIRAH_STRIPE_ANNUAL_CURRENCIES: "GBP,USD",
    SIRAH_STRIPE_ANNUAL_VERIFIED_ROUTES: "GB:GBP",
  });
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "ANNUAL"), true);
  assert.equal(methodAvailable("STRIPE", "US", "USD", "ANNUAL"), false);
  assert.equal(methodAvailable("STRIPE", "US", "GBP", "ANNUAL"), false);
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "MONTHLY"), false);
  assert.equal(methodAvailable("PAYPAL", "GB", "GBP", "ANNUAL"), false);
  delete process.env.SIRAH_BANK_TRANSFER_MONTHLY_VERIFIED_ROUTES;
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "ANNUAL"), true);
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "MONTHLY"), false);
  delete process.env.SIRAH_ANNUAL_TERMS_JSON;
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "ANNUAL"), false);
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "ANNUAL"), false);
});

test("closed verification permits only the authorised saved order and amount, retaining all approvals", async () => {
  enableManual();
  Object.assign(process.env, {
    SIRAH_LIVE_PAYMENTS_APPROVED: "true",
    SIRAH_STRIPE_SECRET_KEY: "sk_live_synthetic",
    SIRAH_STRIPE_WEBHOOK_SECRET: "synthetic",
    SIRAH_STRIPE_ACCOUNT_ID: "acct_test",
    SIRAH_STRIPE_ANNUAL_COUNTRIES: "GB",
    SIRAH_STRIPE_ANNUAL_CURRENCIES: "GBP",
  });
  const saved = await create("GB", "ANNUAL");
  const price = priceFor("GB", "ANNUAL", "STRIPE");
  const grant = {
    orderId: saved.orderId,
    method: "STRIPE",
    plan: "ANNUAL",
    country: "GB",
    currency: "GBP",
    amountMinor: price.amountMinor,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  process.env.SIRAH_CLOSED_VERIFICATION_CHECKOUTS = JSON.stringify([grant]);
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "ANNUAL"), false);
  assert.equal(
    methodAvailable("STRIPE", "GB", "GBP", "ANNUAL", {
      id: saved.orderId,
      amountMinor: price.amountMinor + 1,
    }),
    false,
  );
  const other = await create("GB", "ANNUAL");
  await assert.rejects(
    repriceSirah(other.orderId, other.userId, 0, "GB", "ANNUAL", "STRIPE"),
  );
  const selected = await repriceSirah(
    saved.orderId,
    saved.userId,
    0,
    "GB",
    "ANNUAL",
    "STRIPE",
  );
  assert.equal(selected.method, "STRIPE");
  // Merchant must still be authenticated before any Checkout session is made.
  const stripe = {
    accounts: { retrieve: async () => ({ id: "acct_wrong" }) },
  } as unknown as Stripe;
  await assert.rejects(
    startSirahCheckout(
      saved.orderId,
      saved.userId,
      selected.revision,
      approvedTestTerms.version,
      stripe,
    ),
    /merchant identity/,
  );
  assert.equal(
    canAccessSirah(
      await prisma.sirahOrder.findUniqueOrThrow({
        where: { id: saved.orderId },
      }),
    ),
    false,
  );
  let sessions = 0;
  const verifiedMerchant = {
    accounts: { retrieve: async () => ({ id: "acct_test" }) },
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          sessions++;
          assert.equal(params.mode, "payment");
          assert.equal(
            params.line_items![0].price_data!.unit_amount,
            price.amountMinor,
          );
          return {
            id: "cs_closed_only",
            url: "https://checkout.stripe.com/synthetic-only",
          };
        },
      },
    },
  } as unknown as Stripe;
  await startSirahCheckout(
    saved.orderId,
    saved.userId,
    selected.revision,
    approvedTestTerms.version,
    verifiedMerchant,
  );
  assert.equal(sessions, 1);
  assert.equal(
    (
      await prisma.sirahOrder.findUniqueOrThrow({
        where: { id: saved.orderId },
      })
    ).paidCount,
    0,
  );

  for (const override of [
    { expiresAt: new Date(0).toISOString() },
    { amountMinor: price.amountMinor + 1 },
  ]) {
    process.env.SIRAH_CLOSED_VERIFICATION_CHECKOUTS = JSON.stringify([
      { ...grant, ...override },
    ]);
    await assert.rejects(
      startSirahCheckout(
        saved.orderId,
        saved.userId,
        selected.revision,
        approvedTestTerms.version,
        stripe,
      ),
      /not currently enabled/,
    );
  }
  process.env.SIRAH_CLOSED_VERIFICATION_CHECKOUTS = JSON.stringify([grant]);
  delete process.env.SIRAH_LIVE_PAYMENTS_APPROVED;
  await assert.rejects(
    startSirahCheckout(
      saved.orderId,
      saved.userId,
      selected.revision,
      approvedTestTerms.version,
      stripe,
    ),
    /not currently enabled/,
  );
});

test("manual annual express consents are separate, required server-side and durably confirmed for each receiving route", async () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH"] as const) {
    enableManual();
    const terms = {
      ...approvedTestTerms,
      earlyServiceRequestText:
        "TEST ONLY: I expressly request services during the cancellation period.",
      digitalContentConsentText:
        "TEST ONLY: I expressly consent to immediate recordings and acknowledge the applicable cancellation consequence; the extra full-refund promise remains.",
    };
    process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify(terms);
    const saved = await create("PK", "ANNUAL");
    const order = await repriceSirah(
      saved.orderId,
      saved.userId,
      0,
      "PK",
      "ANNUAL",
      method,
    );
    const input = {
      revision: order.revision,
      method,
      route: "WHATSAPP" as const,
      payerName: "Synthetic payer",
    };
    for (const consents of [
      {},
      { earlyServiceRequested: true },
      { digitalContentConsented: true },
    ]) {
      await assert.rejects(
        submitSirahEvidence(
          order.id,
          saved.userId,
          input,
          null,
          terms.version,
          consents,
        ),
        /separate/,
      );
    }
    assert.equal(
      (await publicSirahOrder(order.id, saved.userId)).paymentState,
      "UNPAID",
    );
    assert.equal(
      await prisma.sirahReceipt.count({ where: { orderId: order.id } }),
      0,
    );
    await submitSirahEvidence(
      order.id,
      saved.userId,
      input,
      null,
      terms.version,
      { earlyServiceRequested: true, digitalContentConsented: true },
    );
    assert.equal(
      (await publicSirahOrder(order.id, saved.userId)).enrolmentState,
      "PENDING",
    );
    await approve(
      await publicSirahOrder(order.id, saved.userId),
      `consented-annual-${method}`,
    );
    const consent = await prisma.sirahAudit.findFirstOrThrow({
      where: { orderId: order.id, action: "EVIDENCE_SUBMITTED" },
    });
    assert.equal(
      (consent.detail as { earlyServiceRequested: boolean })
        .earlyServiceRequested,
      true,
    );
    assert.equal(
      (consent.detail as { digitalContentConsented: boolean })
        .digitalContentConsented,
      true,
    );
    const notices = await prisma.sirahNotification.findMany({
      where: { orderId: order.id, kind: "CONFIRMED" },
    });
    assert.equal(notices.length, 2);
    for (const notice of notices) {
      const text = JSON.stringify(notice);
      assert.ok(text.includes(terms.version));
      assert.ok(text.includes(terms.earlyServiceRequestText));
      assert.ok(text.includes(terms.digitalContentConsentText));
      assert.ok(text.includes("Paid access starts:"));
    }
    const paid = await prisma.sirahOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    assert.equal(paid.amountMinor, 3240000);
    assert.equal(paid.paidCount, 1);
    assert.equal(paid.accessEndsAt, null);
    assert.equal(canAccessSirah(paid), true);
  }
});

test("online annual checkout cannot infer express consents from general terms acceptance or create a provider session early", async () => {
  enableManual();
  const terms = {
    ...approvedTestTerms,
    earlyServiceRequestText: "TEST service request",
    digitalContentConsentText: "TEST recording consent and acknowledgement",
  };
  Object.assign(process.env, {
    SIRAH_ANNUAL_TERMS_JSON: JSON.stringify(terms),
    SIRAH_STRIPE_SECRET_KEY: "sk_test_synthetic",
    SIRAH_STRIPE_WEBHOOK_SECRET: "synthetic",
    SIRAH_STRIPE_ACCOUNT_ID: "acct_test",
    SIRAH_STRIPE_ANNUAL_CURRENCIES: "GBP",
  });
  const saved = await create("GB", "ANNUAL");
  const order = await repriceSirah(
    saved.orderId,
    saved.userId,
    0,
    "GB",
    "ANNUAL",
    "STRIPE",
  );
  let calls = 0;
  const stripe = {
    accounts: {
      retrieve: async () => {
        calls++;
        return { id: "acct_test" };
      },
    },
    checkout: {
      sessions: {
        create: async () => ({
          id: "cs_consented",
          url: "https://checkout.stripe.com/synthetic",
        }),
      },
    },
  } as unknown as Stripe;
  await assert.rejects(
    startSirahCheckout(
      order.id,
      saved.userId,
      order.revision,
      terms.version,
      stripe,
    ),
    /separate/,
  );
  assert.equal(calls, 0);
  assert.equal(
    (await publicSirahOrder(order.id, saved.userId)).paymentState,
    "UNPAID",
  );
  await startSirahCheckout(
    order.id,
    saved.userId,
    order.revision,
    terms.version,
    stripe,
    undefined,
    { earlyServiceRequested: true, digitalContentConsented: true },
  );
  assert.equal(calls, 1);
  const audit = await prisma.sirahAudit.findFirstOrThrow({
    where: { orderId: order.id, action: "TERMS_ACCEPTED" },
  });
  assert.equal(
    (audit.detail as { digitalContentConsented: boolean })
      .digitalContentConsented,
    true,
  );
  const current = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(current.paidCount, 0);
  assert.equal(canAccessSirah(current), false);
});

test("the unapproved Pakistan launch candidate cannot activate a route with unresolved dates", () => {
  enableManual();
  const candidate = readFileSync(
    "docs/sirah-registration/pakistan-annual-launch/annual-terms.candidate.json",
    "utf8",
  );
  process.env.SIRAH_ANNUAL_TERMS_JSON = candidate;
  assert.equal(termsFor("ANNUAL"), null);
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "ANNUAL"), false);
  assert.equal(methodAvailable("JAZZCASH", "PK", "PKR", "ANNUAL"), false);
  // Isolated synthetic parsing check; this does not supply actual approval or dates.
  process.env.SIRAH_ANNUAL_TERMS_JSON = candidate
    .replaceAll("<<COHORT_COMMENCEMENT_DATE>>", "TEST DATE ONLY")
    .replaceAll("<<PUBLICATION_DATE>>", "TEST DATE ONLY");
  assert.equal(termsFor("ANNUAL")?.version, "sirah-pk-annual-v1");
});

test("cohort date stays pending until owner-confirmed; new payment instructions are withheld and old records remain unchanged", async () => {
  enableManual();
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify({
    ...approvedTestTerms,
    requiresConfirmedCommencement: true,
  });
  delete process.env.SIRAH_JAZZCASH_ANNUAL_VERIFIED_ROUTES;
  const { POST } = await import("../app/api/pricing/route");
  const quote = async () =>
    (
      await POST(
        new Request("http://localhost/api/pricing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courseSlug: SIRAH_SLUG,
            countryCode: "PK",
            plan: "ANNUAL",
          }),
        }),
      )
    ).json();
  assert.equal((await publicSirahCohort()).confirmed, false);
  let price = await quote();
  assert.deepEqual(price.methods, []);
  assert.deepEqual(price.manualAccounts, []);
  const saved = await create("PK", "ANNUAL");
  await assert.rejects(
    repriceSirah(
      saved.orderId,
      saved.userId,
      0,
      "PK",
      "ANNUAL",
      "BANK_TRANSFER",
    ),
    /teaching date/,
  );
  await assert.rejects(
    updateSirahCohort(
      {
        revision: 0,
        commencementDate: "2026-11-14",
        ownerConfirmed: false,
        sourceReference: "SYNTHETIC",
        reason: "Synthetic first teaching date test",
      },
      "admin:test",
    ),
    /owner/,
  );
  const confirmed = await updateSirahCohort(
    {
      revision: 0,
      commencementDate: "2026-11-14",
      ownerConfirmed: true,
      sourceReference: "SYNTHETIC TEST ONLY",
      reason: "Synthetic first teaching date test",
    },
    "admin:test",
  );
  assert.equal(confirmed.commencementDate, "2026-11-14");
  assert.equal(confirmed.courseStartFullRefundThrough, "2026-11-28");
  await assert.rejects(
    updateSirahCohort(
      {
        revision: 0,
        commencementDate: null,
        ownerConfirmed: false,
        reason: "Stale synthetic date edit",
      },
      "admin:test",
    ),
    /changed/,
  );
  price = await quote();
  assert.deepEqual(price.methods, ["BANK_TRANSFER"]);
  assert.deepEqual(
    price.manualAccounts.map((a: { method: string }) => a.method),
    ["BANK_TRANSFER"],
  );
  const order = await repriceSirah(
    saved.orderId,
    saved.userId,
    0,
    "PK",
    "ANNUAL",
    "BANK_TRANSFER",
  );
  assert.equal(order.terms?.cohortCommencementDate, "2026-11-14");
  assert.deepEqual(
    order.manualAccounts.map((a) => a.method),
    ["BANK_TRANSFER"],
  );
  assert.equal(order.paidMinor, 0);
  const history = await prisma.sirahCohort.findUniqueOrThrow({
    where: { batchCode: confirmed.batchCode },
  });
  assert.equal(Array.isArray(history.history), true);
  assert.equal(JSON.stringify(price.cohort).includes("admin:test"), false);
});

test("missing cohort migration withholds dated collection while preserving pending registration", async () => {
  enableManual();
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify({
    ...approvedTestTerms,
    requiresConfirmedCommencement: true,
  });
  await prisma.$executeRawUnsafe(
    "RENAME TABLE SirahCohort TO SirahCohort_isolated_missing",
  );
  try {
    const cohort = await publicSirahCohort();
    assert.equal(cohort.schemaAvailable, false);
    assert.equal(cohort.commencementDate, null);
    const saved = await create("PK", "ANNUAL");
    assert.equal(
      (await publicSirahOrder(saved.orderId, saved.userId)).paymentState,
      "UNPAID",
    );
    await assert.rejects(
      repriceSirah(
        saved.orderId,
        saved.userId,
        0,
        "PK",
        "ANNUAL",
        "BANK_TRANSFER",
      ),
      /teaching date/,
    );
  } finally {
    await prisma.$executeRawUnsafe(
      "RENAME TABLE SirahCohort_isolated_missing TO SirahCohort",
    );
  }
});

test("confirmed course-start full-refund protection supersedes unused-month cap and survives an earlier date correction", async () => {
  enableManual();
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify({
    ...approvedTestTerms,
    requiresConfirmedCommencement: true,
    annualRefundBasis: "FULL_UNUSED_MONTHS",
    refundAccessTiming: "CURRENT_MONTH_END",
  });
  const date = pakistanCalendarDate(new Date(Date.now() - 7 * 86400000));
  const cohort = await updateSirahCohort(
    {
      revision: 0,
      commencementDate: date,
      ownerConfirmed: true,
      sourceReference: "SYNTHETIC",
      reason: "Synthetic refund protection clock",
    },
    "admin:test",
  );
  const saved = await create("PK", "ANNUAL");
  let order = await repriceSirah(
    saved.orderId,
    saved.userId,
    0,
    "PK",
    "ANNUAL",
    "BANK_TRANSFER",
  );
  order = await evidence(order, saved.userId);
  await approve(order, "synthetic-course-start-payment");
  const paid = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  await updateSirahCohort(
    {
      revision: cohort.revision,
      commencementDate: pakistanCalendarDate(
        new Date(Date.now() - 100 * 86400000),
      ),
      ownerConfirmed: true,
      sourceReference: "SYNTHETIC CORRECTION",
      reason: "Synthetic correction must preserve promised protection",
    },
    "admin:test",
  );
  const quote = await quoteSirahAnnualRefund(
    order.id,
    paid.revision,
    0,
    "admin:test",
  );
  assert.equal(quote.courseStartProtection.commencementDate, date);
  assert.equal(quote.courseStartProtection.status, "ELIGIBLE_FULL_REFUND");
  assert.equal(quote.additionalRefundMinor, 3240000);
  assert.equal(quote.statutoryCancellationReviewRequired, true);
  await recordSirahRefund(
    order.id,
    "manual:synthetic-full-course-start-refund",
    3240000,
    "PKR",
    "admin:test",
    "Synthetic verified refund; no actual transfer",
  );
  const refunded = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  assert.equal(refunded.paymentState, "REFUNDED");
  assert.equal(canAccessSirah(refunded), false);
  assert.equal(
    (refunded.terms as { cohortCommencementDate: string })
      .cohortCommencementDate,
    date,
  );
  assert.equal(courseStartRefundThrough("2026-11-14"), "2026-11-28");
  assert.equal(
    pakistanCalendarDate(new Date("2026-11-28T18:59:59Z")),
    "2026-11-28",
  );
  assert.equal(
    pakistanCalendarDate(new Date("2026-11-28T19:00:00Z")),
    "2026-11-29",
  );
});

test("an expired cohort-start window preserves the unused-month calculation and separate statutory review", async () => {
  enableManual();
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify({ ...approvedTestTerms, requiresConfirmedCommencement: true });
  await updateSirahCohort({ revision: 0, commencementDate: pakistanCalendarDate(new Date(Date.now() - 100 * 86400000)), ownerConfirmed: true, sourceReference: "SYNTHETIC", reason: "Synthetic expired cohort window" }, "admin:test");
  const saved = await create("PK", "ANNUAL");
  let order = await repriceSirah(saved.orderId, saved.userId, 0, "PK", "ANNUAL", "BANK_TRANSFER");
  order = await evidence(order, saved.userId); await approve(order, "synthetic-after-window");
  const paid = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  const quote = await quoteSirahAnnualRefund(order.id, paid.revision, 11, "admin:test");
  assert.equal(quote.courseStartProtection.status, "EXPIRED");
  assert.equal(quote.additionalRefundMinor, 2970000);
  assert.equal(quote.statutoryCancellationReviewRequired, true);
  assert.equal(quote.policyApprovalRequired, true);
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).refundedMinor, 0);
});

test("Pakistan-only approved terms cannot approve unrelated online routes even with their live verification flags present", () => {
  enableManual();
  const terms = { ...approvedTestTerms, approvedRoutes: ["BANK_TRANSFER:PK:PKR", "JAZZCASH:PK:PKR"] };
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify(terms);
  Object.assign(process.env, {
    SIRAH_LIVE_PAYMENTS_APPROVED: "true", SIRAH_STRIPE_SECRET_KEY: "sk_live_synthetic",
    SIRAH_STRIPE_ACCOUNT_ID: "acct_test", SIRAH_STRIPE_WEBHOOK_SECRET: "synthetic",
    SIRAH_STRIPE_ANNUAL_COUNTRIES: "GB,PK", SIRAH_STRIPE_ANNUAL_CURRENCIES: "GBP,PKR",
    SIRAH_STRIPE_ANNUAL_VERIFIED_ROUTES: "GB:GBP,PK:PKR",
    PAYPAL_ENV: "live", PAYPAL_CLIENT_ID: "synthetic", PAYPAL_CLIENT_SECRET: "synthetic",
    SIRAH_PAYPAL_MERCHANT_ID: "SYNTHETIC", SIRAH_PAYPAL_WEBHOOK_ID: "SYNTHETIC",
    SIRAH_PAYPAL_ANNUAL_COUNTRIES: "GB", SIRAH_PAYPAL_ANNUAL_CURRENCIES: "GBP",
    SIRAH_PAYPAL_ANNUAL_VERIFIED_ROUTES: "GB:GBP",
  });
  assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "ANNUAL"), true);
  assert.equal(methodAvailable("JAZZCASH", "PK", "PKR", "ANNUAL"), true);
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "ANNUAL"), false);
  assert.equal(methodAvailable("STRIPE", "PK", "PKR", "ANNUAL"), false);
  assert.equal(methodAvailable("PAYPAL", "GB", "GBP", "ANNUAL"), false);
  process.env.SIRAH_CLOSED_VERIFICATION_CHECKOUTS = JSON.stringify([{ orderId: "synthetic-scoped-order", method: "STRIPE", country: "GB", currency: "GBP", plan: "ANNUAL", amountMinor: 32389, expiresAt: new Date(Date.now() + 60000).toISOString() }]);
  assert.equal(methodAvailable("STRIPE", "GB", "GBP", "ANNUAL", { id: "synthetic-scoped-order", amountMinor: 32389 }), false);
  for (const approvedRoutes of [[], ["STRIPE:*:GBP"], "BANK_TRANSFER:PK:PKR"]) {
    process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify({ ...terms, approvedRoutes });
    assert.equal(methodAvailable("BANK_TRANSFER", "PK", "PKR", "ANNUAL"), false);
  }
});


test("withdrawn PayPal verification cannot capture an approved order, but real prior settlement is reconciled", async () => {
  enableManual();
  Object.assign(process.env, {
    PAYPAL_ENV: "sandbox", PAYPAL_CLIENT_ID: "synthetic", PAYPAL_CLIENT_SECRET: "synthetic",
    SIRAH_PAYPAL_MERCHANT_ID: "MERCHANT_TEST", SIRAH_PAYPAL_WEBHOOK_ID: "WH_TEST",
    SIRAH_PAYPAL_ANNUAL_CURRENCIES: "GBP",
  });
  const result = await create("GB", "ANNUAL");
  await repriceSirah(result.orderId, result.userId, 0, "GB", "ANNUAL", "PAYPAL");
  await prisma.sirahOrder.update({where: {id:result.orderId},data:{providerOrderId:"ORDER_WITHDRAWN",checkoutToken:"withdrawn-token",paymentState:"PROCESSING",cancelledAt:new Date(),enrolmentState:"CANCELLED"}});
  let settled = false;
  let captures = 0;
  global.fetch = async (raw) => {
    const url = String(raw);
    if (url.endsWith("/oauth2/token")) return Response.json({access_token:"synthetic"});
    if (url.endsWith("/capture")) { captures++; throw Error("No capture may be initiated"); }
    return Response.json({status:settled?"COMPLETED":"APPROVED",purchase_units:[{custom_id:result.orderId,payee:{merchant_id:"MERCHANT_TEST"},amount:{currency_code:"GBP",value:"323.89"},...(settled?{payments:{captures:[{id:"CAPTURE_PRIOR",status:"COMPLETED",amount:{currency_code:"GBP",value:"323.89"}}]}}:{})}]});
  };
  await assert.rejects(()=>verifySirahPaypal(result.orderId,"ORDER_WITHDRAWN",true),/withdrawn/);
  assert.equal(captures,0);
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({where:{id:result.orderId}})).paidMinor,0);
  settled=true;
  await verifySirahPaypal(result.orderId,"ORDER_WITHDRAWN",true);
  const after=await prisma.sirahOrder.findUniqueOrThrow({where:{id:result.orderId}});
  assert.equal(captures,0);
  assert.equal(after.paidMinor,32389);
  assert.equal(after.enrolmentState,"CANCELLED");
  assert.equal(canAccessSirah(after),false);
});


test("new public registrations require a method and current terms; a manual payment needs only the receipt", () => {
  const base = {
    ...payload(),
    acceptedTermsVersion: approvedTestTerms.version,
    residenceConfirmed: true,
  };
  assert.equal(sirahPaymentRegistrationSchema.safeParse(base).success, false);
  assert.equal(
    sirahPaymentRegistrationSchema.safeParse({ ...base, method: null }).success,
    false,
  );
  // Upload-only: no sender details are required for a manual payment; the
  // receipt is required by the route, the amount comes from the order.
  assert.equal(
    sirahPaymentRegistrationSchema.safeParse({
      ...base,
      method: "BANK_TRANSFER",
    }).success,
    true,
  );
  assert.equal(
    sirahPaymentRegistrationSchema.safeParse({
      ...base,
      method: "BANK_TRANSFER",
      acceptedTermsVersion: "",
    }).success,
    false,
  );
  const sender = {
    payerName: "Synthetic Sender",
    senderAccount: "TEST-12345678",
    transactionReference: "TEST-REF-123",
    paymentDate: "2026-11-08",
  };
  const manual = {
    ...base,
    method: "BANK_TRANSFER",
    manualPayment: sender,
    manualAmountConfirmed: true,
  };
  // An older page that still sends sender details is accepted, and what it
  // sends is still checked.
  assert.equal(sirahPaymentRegistrationSchema.safeParse(manual).success, true);
  for (const key of [
    "payerName",
    "senderAccount",
    "transactionReference",
    "paymentDate",
  ]) {
    assert.equal(
      sirahPaymentRegistrationSchema.safeParse({
        ...manual,
        manualPayment: { ...sender, [key]: "" },
      }).success,
      false,
      key,
    );
  }
  assert.equal(
    sirahPaymentRegistrationSchema.safeParse({
      ...manual,
      manualAmountConfirmed: false,
    }).success,
    false,
  );
  assert.equal(
    sirahPaymentRegistrationSchema.safeParse({
      ...manual,
      residenceConfirmed: false,
    }).success,
    false,
  );
  assert.equal(
    sirahPaymentRegistrationSchema.safeParse({ ...manual, method: "STRIPE" })
      .success,
    false,
  );
  assert.equal(
    sirahPaymentRegistrationSchema.safeParse({ ...base, method: "STRIPE" })
      .success,
    true,
  );
  assert.equal(
    sirahReceiptEvidenceSchema.safeParse({
      revision: 0,
      method: "BANK_TRANSFER",
      route: "WHATSAPP",
      ...sender,
    }).success,
    false,
  );
  assert.equal(
    sirahReceiptEvidenceSchema.safeParse({
      revision: 0,
      method: "BANK_TRANSFER",
      route: "UPLOAD",
      ...sender,
    }).success,
    true,
  );
  // The receipt file alone: no details at all, and no sender fields.
  assert.deepEqual(sirahReceiptEvidenceSchema.parse({}), { route: "UPLOAD" });
  assert.equal(
    sirahReceiptEvidenceSchema.safeParse({ revision: 3, method: "JAZZCASH" }).success,
    true,
  );
  assert.equal(
    sirahReceiptEvidenceSchema.safeParse({ unexpected: "x" }).success,
    false,
  );
});

async function initialManualPayment() {
  const data = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "#fff" },
  })
    .png()
    .toBuffer();
  return {
    acceptedTermsVersion: approvedTestTerms.version,
    accessConsents: {},
    manual: {
      receipt: await validateSirahReceipt(data, "initial-receipt.png"),
      details: {
        payerName: "Synthetic Sender",
        senderAccount: "TEST-12345678",
        transactionReference: "TEST-REF-123",
        paymentDate: "2026-11-08",
      },
    },
  };
}

test("new manual registration commits its receipt and review state together for both approved methods and plans", async () => {
  enableManual();
  for (const method of ["BANK_TRANSFER", "JAZZCASH"] as const)
    for (const plan of ["MONTHLY", "ANNUAL"] as const) {
      const payment = await initialManualPayment();
      const created = await registerSirah(
        { ...payload("PK", plan), method },
        undefined,
        payment,
      );
      const order = await publicSirahOrder(created.orderId, created.userId);
      assert.equal(order.method, method);
      assert.equal(order.paymentState, "AWAITING_REVIEW");
      assert.equal(order.enrolmentState, "PENDING");
      assert.equal(order.paidMinor, 0);
      assert.equal(order.receipts.length, 1);
      assert.equal(order.amountMinor, plan === "MONTHLY" ? 350000 : 3240000);
      const evidence = await prisma.sirahAudit.findFirstOrThrow({
        where: { orderId: order.id, action: "EVIDENCE_SUBMITTED" },
      });
      const detail = evidence.detail as Record<string, unknown>;
      assert.equal(detail.senderAccount, "TEST-12345678");
      assert.equal(detail.transactionReference, "TEST-REF-123");
      assert.equal(detail.receiptHash, payment.manual.receipt.sha256);
      assert.equal(
        await prisma.sirahNotification.count({
          where: { orderId: order.id, kind: "REGISTERED" },
        }),
        0,
      );
      assert.ok(
        (await prisma.sirahNotification.count({
          where: { orderId: order.id, kind: "SUBMITTED" },
        })) > 0,
      );
      assert.equal(
        canAccessSirah(
          await prisma.sirahOrder.findUniqueOrThrow({
            where: { id: created.orderId },
          }),
        ),
        false,
      );
    }
});

test("manual receipt storage failure rolls back the account and registration", async () => {
  enableManual();
  const payment = await initialManualPayment();
  // Inject a database storage failure after user/order creation inside the transaction.
  payment.manual.receipt.filename = "x".repeat(300);
  await assert.rejects(
    registerSirah(
      { ...payload(), method: "BANK_TRANSFER" },
      undefined,
      payment,
    ),
  );
  assert.equal(await prisma.user.count(), 0);
  assert.equal(await prisma.sirahOrder.count(), 0);
  assert.equal(await prisma.sirahReceipt.count(), 0);
});

test("retrying a submitted manual registration reuses its order and receipt without duplicate review notices", async () => {
  enableManual();
  const input = { ...payload(), method: "BANK_TRANSFER" as const };
  const payment = await initialManualPayment();
  const first = await registerSirah(input, undefined, payment);
  const count = await prisma.sirahNotification.count();
  const retry = await registerSirah(input, first.userId, payment);
  assert.equal(retry.orderId, first.orderId);
  assert.equal(retry.existing, true);
  assert.equal(await prisma.sirahOrder.count(), 1);
  assert.equal(await prisma.sirahReceipt.count(), 1);
  assert.equal(await prisma.sirahNotification.count(), count);
});

test("new registration does not create an account when payment consent is missing or stale", async () => {
  enableManual();
  const input = { ...payload(), method: "BANK_TRANSFER" as const };
  const payment = await initialManualPayment();
  await assert.rejects(
    registerSirah(input, undefined, {
      ...payment,
      acceptedTermsVersion: "STALE-TERMS",
    }),
    /current payment/,
  );
  const explicit = {
    ...approvedTestTerms,
    earlyServiceRequestText: "Synthetic express consent",
  };
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(explicit);
  // A manual payer consents by submitting, but an explicit refusal is kept.
  await assert.rejects(
    registerSirah(input, undefined, {
      ...payment,
      accessConsents: { earlyServiceRequested: false },
    }),
    /required service-start/,
  );
  assert.equal(await prisma.user.count(), 0);
  assert.equal(await prisma.sirahOrder.count(), 0);
});

test("upload-only manual registration locks the order's terms and records the consents given by submitting", async () => {
  enableManual();
  const explicit = {
    ...approvedTestTerms,
    earlyServiceRequestText: "Synthetic express request",
    digitalContentConsentText: "Synthetic express consent",
  };
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(explicit);
  const payment = await initialManualPayment();
  // What the upload-only form sends: no sender details, no amount, no
  // consent flags (the route and registerSirah fill them).
  const created = await registerSirah(
    { ...payload("PK", "MONTHLY"), method: "BANK_TRANSFER" },
    undefined,
    { ...payment, accessConsents: {}, manual: { ...payment.manual, details: {} } },
  );
  const row = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: created.orderId } });
  // Terms lock: the snapshot later months' in-app upload depends on.
  assert.equal((row.terms as { version?: string } | null)?.version, explicit.version);
  assert.equal(row.paymentState, "AWAITING_REVIEW");
  assert.equal(row.paidMinor, 0);
  const order = await publicSirahOrder(created.orderId, created.userId);
  assert.equal(order.manualEvidenceAllowed, true);
  const evidence = await prisma.sirahAudit.findFirstOrThrow({
    where: { orderId: created.orderId, action: "EVIDENCE_SUBMITTED" },
  });
  const detail = evidence.detail as Record<string, unknown>;
  assert.equal(detail.termsVersion, explicit.version);
  assert.equal(detail.earlyServiceRequested, true);
  assert.equal(detail.digitalContentConsented, true);
  assert.equal(detail.claimedAmountMinor, row.amountMinor);
  assert.equal(detail.senderAccount, undefined);
});


test("admin manual approval uses the saved fee and submitted reference without retyping", async()=>{
 const r=await manualOrder();const order=await evidence(r.order,r.userId);
 assert.equal(sirahAdminActionSchema.safeParse({orderId:order.id,revision:order.revision,action:"APPROVE",verifiedTransfer:true}).success,true);
 await actOnSirahOrder({orderId:order.id,revision:order.revision,action:"APPROVE",verifiedTransfer:true},"admin:review-test");
 const paid=await publicSirahOrder(order.id,r.userId);assert.equal(paid.paymentState,"PAID");assert.equal(paid.enrolmentState,"ACTIVE");assert.equal(paid.paidMinor,350000);assert.equal((await prisma.sirahOrder.findUniqueOrThrow({where:{id:order.id}})).paidCount,1);
 const audit=await prisma.sirahAudit.findFirstOrThrow({where:{orderId:order.id,action:"PAYMENT_VERIFIED"}});
 assert.match(String((audit.detail as Record<string,unknown>).note),/submitted receipt reference/);
 const repeated=await actOnSirahOrder({orderId:order.id,revision:order.revision,action:"APPROVE",verifiedTransfer:true},"admin:retry");assert.ok("duplicate" in repeated && repeated.duplicate);
 assert.equal(await prisma.sirahPaymentEvent.count({where:{orderId:order.id}}),1);
});

test("optional approval fields never remove staff confirmation or exact amount checks",async()=>{
 const r=await manualOrder();const order=await evidence(r.order,r.userId);
 assert.equal(sirahAdminActionSchema.safeParse({orderId:order.id,revision:order.revision,action:"APPROVE"}).success,false);
 await assert.rejects(actOnSirahOrder({orderId:order.id,revision:order.revision,action:"APPROVE"},"admin:test"),/funds were received/);
 await assert.rejects(actOnSirahOrder({orderId:order.id,revision:order.revision,action:"APPROVE",verifiedTransfer:true,verifiedAmount:"1",currency:"PKR"},"admin:test"),/does not match/);
 assert.equal((await publicSirahOrder(order.id,r.userId)).paidMinor,0);
 assert.equal(sirahAdminActionSchema.safeParse({orderId:order.id,revision:order.revision,action:"CANCEL"}).success,true);
 assert.equal(sirahAdminActionSchema.safeParse({orderId:order.id,revision:order.revision,action:"REFUND",verifiedAmount:"3500",currency:"PKR"}).success,false);
});

test("missing bank references use an auditable internal review reference without duplicate credits",async()=>{
 const r=await manualOrder();const order=await evidence(r.order,r.userId);
 const old=await prisma.sirahAudit.findFirstOrThrow({where:{orderId:order.id,action:"EVIDENCE_SUBMITTED"}});
 await prisma.sirahAudit.update({where:{id:old.id},data:{detail:{...(old.detail as Record<string,string>),transactionReference:null}}});
 const action={orderId:order.id,revision:order.revision,action:"APPROVE" as const,verifiedTransfer:true};
 await actOnSirahOrder(action,"admin:no-reference");await actOnSirahOrder(action,"admin:retry");
 const audit=await prisma.sirahAudit.findFirstOrThrow({where:{orderId:order.id,action:"PAYMENT_VERIFIED"}});
 const note=String((audit.detail as Record<string,unknown>).note);assert.match(note,/internal review reference \(no bank reference supplied\)/);assert.match(note,/TGA-REVIEW-/);
 assert.equal(await prisma.sirahPaymentEvent.count({where:{orderId:order.id}}),1);
});

test("automatically reused receipt references still prevent one bank payment crediting two registrations",async()=>{
 const a=await manualOrder();const first=await evidence(a.order,a.userId);
 const b=await manualOrder();const second=await evidence(b.order,b.userId);
 await actOnSirahOrder({orderId:first.id,revision:first.revision,action:"APPROVE",verifiedTransfer:true},"admin:a");
 await assert.rejects(actOnSirahOrder({orderId:second.id,revision:second.revision,action:"APPROVE",verifiedTransfer:true},"admin:b"),(error:unknown)=>(error as {status?:number}).status===422&&/already been used to verify .* on registration /.test(String((error as Error).message)));
 assert.equal((await prisma.sirahOrder.findUniqueOrThrow({where:{id:second.id}})).paidCount,0);
 // Staff who verify a separate transfer enter its own reference; that credits the second registration once.
 await actOnSirahOrder({orderId:second.id,revision:second.revision,action:"APPROVE",verifiedTransfer:true,transactionReference:"SEPARATE-TRANSFER-REF"},"admin:b");
 assert.equal((await prisma.sirahOrder.findUniqueOrThrow({where:{id:second.id}})).paidCount,1);
});

test("country and manual/Stripe/PayPal filters constrain totals, rows and CSV together",async()=>{
 const a=await manualOrder();const b=await manualOrder();await prisma.sirahOrder.update({where:{id:b.order.id},data:{method:"JAZZCASH"}});
 const gb=await create("GB");await prisma.sirahOrder.update({where:{id:gb.orderId},data:{method:"STRIPE"}});
 const us=await create("US");await prisma.sirahOrder.update({where:{id:us.orderId},data:{method:"PAYPAL"}});
 const manual=await listSirahAdmin(new URLSearchParams({country:"PK",method:"MANUAL"}));assert.equal(manual.total,2);assert.ok(manual.rows.every(x=>x.countryCode==="PK"&&["BANK_TRANSFER","JAZZCASH"].includes(x.method!)));
 const stripe=await listSirahAdmin(new URLSearchParams({country:"GB",method:"STRIPE"}));assert.equal(stripe.total,1);assert.equal(stripe.rows[0].id,gb.orderId);
 const pp=await listSirahAdmin(new URLSearchParams({country:"US",method:"PAYPAL"}));assert.equal(pp.total,1);assert.equal(pp.rows[0].id,us.orderId);
 const {sirahCsv}=await import("../services/sirah-admin.service");const csv=sirahCsv(stripe);assert.ok(csv.includes(stripe.rows[0].reference));assert.ok(!csv.includes(a.order.reference));
 await assert.rejects(listSirahAdmin(new URLSearchParams({country:"ZZ"})),/valid country/);
 await assert.rejects(listSirahAdmin(new URLSearchParams({method:"FAKE"})),/valid payment method/);
});

test("staff can return rejected manual evidence to pending, but cannot reset a paid ledger",async()=>{
 const r=await manualOrder();let order=await evidence(r.order,r.userId);
 await actOnSirahOrder({orderId:order.id,revision:order.revision,action:"REJECT"},"admin:review");order=await publicSirahOrder(order.id,r.userId);
 await actOnSirahOrder({orderId:order.id,revision:order.revision,action:"PENDING"},"admin:review");order=await publicSirahOrder(order.id,r.userId);
 assert.equal(order.paymentState,"AWAITING_REVIEW");assert.equal(order.paidMinor,0);assert.equal(order.enrolmentState,"PENDING");assert.equal(order.receipts.length,1);
 await actOnSirahOrder({orderId:order.id,revision:order.revision,action:"APPROVE",verifiedTransfer:true},"admin:review");order=await publicSirahOrder(order.id,r.userId);
 await assert.rejects(actOnSirahOrder({orderId:order.id,revision:order.revision,action:"PENDING"},"admin:review"),/unpaid manual/);
 assert.equal((await publicSirahOrder(order.id,r.userId)).paidMinor,350000);
});


async function personalOffer() {
  enableManual();
  const input = { ...payload(), method: "BANK_TRANSFER" as const, couponCode: "TEST-PERSONAL-MANUAL" };
  const grant = await prisma.sirahManualDiscount.create({ data: { email: input.email, codeHash: discountCodeHash(input.couponCode), batchCode: "beyond-chronology-2026", countryCode: "PK", plan: "MONTHLY", currency: "PKR", amountMinor: 300000 } });
  return { input, grant };
}
async function quoteOffer(body: Record<string, unknown>) {
  const r = await personalPricing(new Request("http://localhost/api/pricing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseSlug: SIRAH_SLUG, countryCode: "PK", plan: "MONTHLY", method: "BANK_TRANSFER", ...body }) }));
  return { status: r.status, data: await r.json(), cache: r.headers.get("cache-control") };
}
test("personal manual code is email-scoped and quotes PKR 3000 only for eligible Pakistan monthly bank/JazzCash payments", async () => {
  const { input, grant } = await personalOffer();
  assert.equal(await manualDiscountEligible(input.email.toUpperCase()), true);
  assert.equal(await manualDiscountEligible("unrelated@example.test"), false);
  for (const method of ["BANK_TRANSFER", "JAZZCASH"]) {
    const result = await quoteOffer({ email: input.email, couponCode: input.couponCode.toLowerCase(), method });
    assert.equal(result.status, 200);
    assert.equal(result.data.pricing.amountMinor, 300000);
    assert.equal(result.data.pricing.totalMinor, 3600000);
    assert.equal(result.data.pricing.discount.originalAmountMinor, 350000);
    assert.equal(JSON.stringify(result.data).includes(grant.id), false);
    assert.equal(result.cache, "private, no-store");
  }
  assert.equal((await quoteOffer({ email: input.email })).data.pricing.amountMinor, 350000);
  // Each group below is an independent validation check. The per-email coupon
  // limit (5/min, added in a5249c0) would otherwise refuse the 6th quote here,
  // so reset it between groups; the limit itself is asserted at the end.
  resetRateLimitsForTests();
  for (const change of [{ email: "unrelated@example.test" }, { countryCode: "GB" }, { plan: "ANNUAL" }, { method: "STRIPE" }, { method: "PAYPAL" }, { couponCode: "WRONG" }]) {
    assert.equal((await quoteOffer({ email: input.email, couponCode: input.couponCode, ...change })).status, 400);
  }
  resetRateLimitsForTests();
  await prisma.sirahManualDiscount.update({ where: { id: grant.id }, data: { isActive: false } });
  assert.equal((await quoteOffer({ email: input.email, couponCode: input.couponCode })).status, 400);
  // The coupon-guessing limit still applies: the 6th coupon quote for one email within a minute is refused.
  resetRateLimitsForTests();
  for (let attempt = 1; attempt <= 5; attempt++)
    assert.equal((await quoteOffer({ email: input.email, couponCode: input.couponCode })).status, 400);
  const limited = await quoteOffer({ email: input.email, couponCode: input.couponCode });
  assert.equal(limited.status, 429);
  assert.equal(limited.cache, "private, no-store");
});
test("discounted manual registration saves the server fee, preserves it across bank/JazzCash choices, and enrols only after verified funds", async () => {
  const { input, grant } = await personalOffer();
  const created = await registerSirah(input);
  let order = await publicSirahOrder(created.orderId, created.userId);
  assert.equal(order.amountMinor, 300000);
  assert.equal(order.paymentState, "UNPAID");
  assert.equal(canAccessSirah(await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })), false);
  order = await repriceSirah(order.id, created.userId, order.revision, "PK", "MONTHLY", "JAZZCASH");
  assert.equal(order.amountMinor, 300000);
  assert.ok(order.discount?.applied);
  order = await evidence(order, created.userId);
  assert.equal(order.paymentState, "AWAITING_REVIEW");
  await approve(order, "discounted-transfer");
  const paid = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(paid.paidMinor, 300000);
  assert.equal(paid.enrolmentState, "ACTIVE");
  const registration = await prisma.registration.findUniqueOrThrow({ where: { id: paid.registrationId! } });
  assert.equal(registration.baseAmount, 350000);
  assert.equal(registration.couponDiscountAmount, 50000);
  assert.equal(registration.finalAmount, 300000);
  // Single-use codes are redeemed on the first verified payment (redemption
  // limits), so re-applying the code to the paid order is refused and the
  // agreed fee is untouched.
  const redeemed = await prisma.sirahManualDiscount.findUniqueOrThrow({ where: { id: grant.id } });
  assert.equal(redeemed.redeemedCount, 1);
  assert.equal(redeemed.redeemedOrderId, order.id);
  await assert.rejects(repriceSirah(order.id, created.userId, paid.revision, "PK", "MONTHLY", "BANK_TRANSFER", input.couponCode), /already been used/);
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).amountMinor, 300000);
  await prisma.sirahOrder.update({ where: { id: order.id }, data: { paymentState: "UNPAID" } });
  order = await publicSirahOrder(order.id, created.userId);
  order = await evidence(order, created.userId);
  await approve(order, "discounted-renewal");
  const renewed = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(renewed.paidMinor, 600000);
  assert.equal(renewed.paidCount, 2);
  assert.equal(renewed.amountMinor, 300000);
});
test("personal codes cannot reprice another account, stack with annual pricing, or persist after changing to a non-manual route", async () => {
  const { input } = await personalOffer();
  const created = await registerSirah(input);
  const order = await publicSirahOrder(created.orderId, created.userId);
  // This grant is bound to one email (codes may now also be unbound), so any
  // other account is refused with the specific email-binding reason.
  await assert.rejects(registerSirah({ ...payload(), method: "BANK_TRANSFER", couponCode: input.couponCode }), /linked to a different email address/);
  await assert.rejects(registerSirah({ ...payload("PK", "ANNUAL"), email: input.email, method: "BANK_TRANSFER", couponCode: input.couponCode }, created.userId), /not valid/);
  const other = await create();
  await assert.rejects(repriceSirah(other.orderId, other.userId, 0, "PK", "MONTHLY", "BANK_TRANSFER", input.couponCode), /linked to a different email address/);
  assert.equal((await publicSirahOrder(other.orderId, other.userId)).amountMinor, 350000);
  const annual = await repriceSirah(order.id, created.userId, order.revision, "PK", "ANNUAL", "BANK_TRANSFER");
  assert.equal(annual.amountMinor, 3240000);
  assert.equal(annual.discount, null);
  const normal = await repriceSirah(order.id, created.userId, annual.revision, "PK", "MONTHLY", "BANK_TRANSFER");
  assert.equal(normal.amountMinor, 350000);
});


test("personal fee terms replace the standard manual amount and preserve cancellation/refund protections", () => {
  const terms = { ...approvedTestTerms, commitment: "Card PKR 3,000; bank PKR 3,500 per verified month. Renewals voluntary.", tax: "Final manual price PKR 3500.00 includes any applicable tax." } as const;
  const discounted = withManualDiscountTerms(terms, { grantId: "synthetic", originalAmountMinor: 350000, amountMinor: 300000, label: "Personal discount" })!;
  assert.ok(discounted.commitment.includes("bank PKR 3,000"));
  assert.ok(!discounted.commitment.includes("3,500"));
  assert.ok(discounted.tax.includes("PKR 3,000"));
  assert.ok(!discounted.tax.includes("3500"));
  assert.equal(discounted.refund, terms.refund);
  assert.equal(discounted.cancellation, terms.cancellation);
  assert.notEqual(discounted.version, terms.version);
  assert.equal(withManualDiscountTerms(terms, null), terms);
});


test("routine registration copies are student-only while payment reviews still reach staff", async () => {
  process.env.ADMIN_NOTIFICATION_EMAIL = "Admin@Example.test, admin@example.test";
  const result = await create();
  const notices = await prisma.sirahNotification.findMany({ where: { orderId: result.orderId, kind: "REGISTERED" } });
  assert.equal(notices.length, 1);
  assert.notEqual(notices[0].toEmail, "admin@example.test");
  await prisma.$transaction(tx => queueSirahNotice(tx, result.orderId, "CHECKOUT_REVIEW", "test-review"));
  const reviews = await prisma.sirahNotification.findMany({ where: { orderId: result.orderId, kind: "CHECKOUT_REVIEW" } });
  assert.deepEqual(reviews.map(n => n.toEmail), ["admin@example.test"]);
  await prisma.$transaction(tx => queueSirahNotice(tx, result.orderId, "SUBMITTED", "test-submitted"));
  assert.equal(await prisma.sirahNotification.count({ where: { orderId: result.orderId, kind: "SUBMITTED" } }), 2);
});

test("previously queued routine admin copies are suppressed without sending or losing the audit record", async () => {
  const result = await create();
  await prisma.sirahNotification.create({ data: { key: randomUUID(), orderId: result.orderId, toEmail: "admin@example.test", kind: "REGISTERED", payload: { subject: "Old copy", text: "old", html: "old" } } });
  process.env.RESEND_API_KEY = "synthetic";
  process.env.EMAIL_FROM = "sender@example.test";
  const recipients: string[] = [];
  global.fetch = async (_url, init) => { recipients.push(...JSON.parse(String(init?.body)).to); return Response.json({ id: "synthetic-mail" }); };
  await dispatchSirahNotifications(result.orderId);
  assert.ok(!recipients.includes("admin@example.test"));
  assert.equal(await prisma.sirahNotification.count({ where: { orderId: result.orderId, state: "SUPPRESSED", toEmail: "admin@example.test" } }), 1);
});

test("provider quota errors retain essential notices and respect Retry-After without a retry storm", async () => {
  const result = await create();
  await prisma.$transaction(tx => queueSirahNotice(tx, result.orderId, "SUBMITTED", "quota-test"));
  process.env.RESEND_API_KEY = "synthetic";
  process.env.EMAIL_FROM = "sender@example.test";
  let calls = 0;
  global.fetch = async () => { calls++; return Response.json({ name: "daily_quota_exceeded" }, { status: 429, headers: { "Retry-After": "7200" } }); };
  await dispatchSirahNotifications(result.orderId);
  const firstCalls = calls;
  assert.equal(firstCalls, 1);
  const deferred = await prisma.sirahNotification.findFirstOrThrow({ where: { orderId: result.orderId, state: "FAILED" } });
  assert.ok(deferred.lockedUntil!.getTime() > Date.now() + 7100000);
  await dispatchSirahNotifications(result.orderId);
  assert.equal(calls, firstCalls);
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: result.orderId } })).paymentState, "UNPAID");
});


test("routine operational test emails do not consume student delivery quota", async () => {
  const { sendTransactionalEmail } = await import("../lib/email");
  delete process.env.ALLOW_OPERATIONAL_TEST_EMAILS;
  process.env.RESEND_API_KEY = "synthetic";
  process.env.EMAIL_FROM = "sender@example.test";
  let calls = 0;
  global.fetch = async () => { calls++; return Response.json({ id: "unexpected" }); };
  const result = await sendTransactionalEmail({ to: "admin@example.test", emailType: "SIRAH_OPS_test-run", subject: "Diagnostic", text: "test", html: "test" });
  assert.equal(result.status, "SKIPPED");
  assert.equal(calls, 0);
  assert.equal(await prisma.emailLog.count({ where: { emailType: "SIRAH_OPS_test-run", status: "SKIPPED" } }), 1);
});

test("known quota rejections recover after the daily reset even for old notices; ambiguous old sends stay held", async () => {
  const result = await create();
  process.env.RESEND_API_KEY = "synthetic";
  process.env.EMAIL_FROM = "sender@example.test";
  global.fetch = async () => Response.json({ name: "daily_quota_exceeded" }, { status: 429 });
  await dispatchSirahNotifications(result.orderId);
  const deferred = await prisma.sirahNotification.findFirstOrThrow({ where: { orderId: result.orderId, state: "FAILED" } });
  assert.match(deferred.error || "", /^PROVIDER_LIMIT_REJECTED:/);
  assert.equal(deferred.lockedUntil?.getUTCHours(), 0); assert.equal(deferred.lockedUntil?.getUTCMinutes(), 1);
  await prisma.sirahNotification.update({ where: { id: deferred.id }, data: { createdAt: new Date(Date.now() - 48 * 3600000), lockedUntil: new Date(0) } });
  let calls = 0;
  global.fetch = async () => { calls++; return Response.json({ id: "recovered-email" }); };
  await dispatchSirahNotifications(result.orderId);
  assert.equal((await prisma.sirahNotification.findUniqueOrThrow({ where: { id: deferred.id } })).state, "SENT");
  assert.equal(calls, 1);
  const other = await create();
  const unknown = await prisma.sirahNotification.findFirstOrThrow({ where: { orderId: other.orderId } });
  await prisma.sirahNotification.update({ where: { id: unknown.id }, data: { state: "FAILED", attempts: 1, error: "Unknown network outcome", createdAt: new Date(Date.now() - 48 * 3600000), lockedUntil: null } });
  calls = 0;
  await dispatchSirahNotifications(other.orderId);
  assert.equal(calls, 0);
  assert.equal((await prisma.sirahNotification.findUniqueOrThrow({ where: { id: unknown.id } })).state, "DELIVERY_UNKNOWN");
});

test("staff recover unsubmitted Meezan and JazzCash payments without inventing a student receipt", async () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH"] as const) {
    enableManual();
    const r = await create();
    const order = await repriceSirah(r.orderId, r.userId, 0, "PK", "MONTHLY", method);
    const action = { orderId: order.id, revision: order.revision, action: "APPROVE" as const, verifiedTransfer: true, note: "Staff checked the receiving account and matched the sender independently.", transactionReference: `RECOVERY-${method}` };
    await assert.rejects(actOnSirahOrder({ ...action, note: undefined }, "reviewer:synthetic"), /how staff verified/);
    await actOnSirahOrder(action, "reviewer:synthetic");
    await actOnSirahOrder(action, "reviewer:synthetic-retry");
    const paid = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal(paid.paymentState, "PAID"); assert.equal(paid.enrolmentState, "ACTIVE");
    assert.equal(paid.paidCount, 1); assert.equal(paid.paidMinor, order.amountMinor);
    assert.equal(await prisma.sirahReceipt.count({ where: { orderId: order.id } }), 0);
    assert.equal(await prisma.sirahAudit.count({ where: { orderId: order.id, action: "EVIDENCE_SUBMITTED" } }), 0);
    assert.equal(await prisma.sirahAudit.count({ where: { orderId: order.id, action: "MANUAL_PAYMENT_RECOVERED" } }), 1);
    assert.equal(await prisma.enrollment.count({ where: { userId: r.userId, status: "ACTIVE" } }), 1);
    assert.equal(paid.accessEndsAt?.toISOString(), graceEndFor(paid.cycleFirstDueAt!, DEFAULT_SIRAH_CYCLE).toISOString());
    assert.equal(await prisma.sirahNotification.count({ where: { orderId: order.id, kind: "CONFIRMED" } }), 2);
  }
});

test("missing-method recovery requires an explicit manual method and preserves the saved fee atomically", async () => {
  enableManual(); const r = await create("PK", "ANNUAL");
  const order = await publicSirahOrder(r.orderId, r.userId);
  const action = { orderId: order.id, revision: order.revision, action: "APPROVE" as const, verifiedTransfer: true, note: "Staff matched the received transfer against the saved student reference.", manualMethod: "JAZZCASH" as const, transactionReference: "MISSING-METHOD-RECOVERY" };
  await assert.rejects(actOnSirahOrder({ ...action, manualMethod: undefined }, "admin:test"));
  await assert.rejects(actOnSirahOrder({ ...action, verifiedTransfer: false }, "admin:test"), /funds were received/);
  await assert.rejects(actOnSirahOrder({ ...action, verifiedAmount: "1" }, "admin:test"), /does not match/);
  assert.equal((await publicSirahOrder(order.id, r.userId)).method, null);
  assert.equal(await prisma.sirahPaymentEvent.count(), 0);
  await actOnSirahOrder(action, "admin:test");
  const paid = await publicSirahOrder(order.id, r.userId);
  assert.equal(paid.method, "JAZZCASH"); assert.equal(paid.paidMinor, 3240000);
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: paid.id } })).accessEndsAt, null);
  assert.equal(paid.paymentState, "PAID"); assert.equal(paid.enrolmentState, "ACTIVE");
  const audit = await prisma.sirahAudit.findFirstOrThrow({ where: { orderId: order.id, action: "MANUAL_PAYMENT_RECOVERED" } });
  assert.equal((audit.detail as Record<string, unknown>).previousMethod, null);
});

test("manual recovery cannot override online checkout, another market, stale edits or an existing provider reference", async () => {
  const r = await manualOrder();
  const action = { orderId: r.order.id, revision: r.order.revision, action: "APPROVE" as const, verifiedTransfer: true, note: "Synthetic staff receiving-account check", manualMethod: "BANK_TRANSFER" as const };
  for (const method of ["STRIPE", "PAYPAL"]) {
    await prisma.sirahOrder.update({ where: { id: r.order.id }, data: { method } });
    await assert.rejects(actOnSirahOrder(action, "admin:test"), /Online payments/);
  }
  await prisma.sirahOrder.update({ where: { id: r.order.id }, data: { method: null, countryCode: "GB", currency: "GBP" } });
  await assert.rejects(actOnSirahOrder(action, "admin:test"));
  await prisma.sirahOrder.update({ where: { id: r.order.id }, data: { method: null, countryCode: "PK", currency: "PKR", providerOrderId: "SYNTHETIC_EXISTING_CHECKOUT" } });
  await assert.rejects(actOnSirahOrder(action, "admin:test"));
  await prisma.sirahOrder.update({ where: { id: r.order.id }, data: { method: "BANK_TRANSFER", providerOrderId: null, revision: { increment: 1 } } });
  await assert.rejects(actOnSirahOrder(action, "admin:test"), /already changed/);
  assert.equal(await prisma.sirahPaymentEvent.count(), 0);
});

test("concurrent recovery reviews cannot credit an unsubmitted payment twice", async () => {
  const r = await manualOrder();
  const action = { orderId: r.order.id, revision: r.order.revision, action: "APPROVE" as const, verifiedTransfer: true, note: "Synthetic staff receiving-account check" };
  const results = await Promise.allSettled([
    actOnSirahOrder({ ...action, transactionReference: "RECOVERY-A" }, "reviewer:a"),
    actOnSirahOrder({ ...action, transactionReference: "RECOVERY-B" }, "reviewer:b"),
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(await prisma.sirahPaymentEvent.count({ where: { orderId: r.order.id } }), 1);
  const order = await publicSirahOrder(r.order.id, r.userId);
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: order.id } })).paidCount, 1); assert.equal(order.paidMinor, r.order.amountMinor);
});

test("receipt content accepts WebP and missing file metadata while rejecting disguised non-images", async () => {
  const bytes = await sharp({ create: { width: 200, height: 100, channels: 3, background: "white" } }).webp().toBuffer();
  const receipt = await validateSirahReceipt(bytes, "phone-screenshot.webp");
  assert.equal(receipt.mime, "image/webp");
  const unnamed = await validateSirahReceipt(bytes, "phone-upload");
  assert.equal(unnamed.mime, "image/webp");
  await assert.rejects(validateSirahReceipt(Buffer.from("not an image"), "fake.webp"), /contents/);
});

test("legacy awaiting-review orders with no method still require explicit staff recovery", async () => {
  enableManual(); const r = await create();
  await prisma.sirahOrder.update({ where: { id: r.orderId }, data: { paymentState: "AWAITING_REVIEW" } });
  const action = { orderId: r.orderId, revision: 0, action: "APPROVE" as const, verifiedTransfer: true, manualMethod: "BANK_TRANSFER" as const };
  await assert.rejects(actOnSirahOrder(action, "admin:test"), /how staff verified/);
  await actOnSirahOrder({ ...action, note: "The merchant independently matched this legacy transfer." }, "admin:test");
  const order = await publicSirahOrder(r.orderId, r.userId);
  assert.equal(order.method, "BANK_TRANSFER"); assert.equal(order.paymentState, "PAID");
});

// ---------------------------------------------------------------------------
// Admin custom payment link: checkout-reset guarantees against real MySQL.
// ---------------------------------------------------------------------------
function customLinkStripe() {
  const sessions = new Map<string, Record<string, unknown>>();
  const expired: string[] = [];
  let seq = 0;
  const client = {
    accounts: { retrieve: async () => ({ id: "acct_synthetic", charges_enabled: true }) },
    checkout: {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          const line = (params.line_items as { price_data: { currency: string; unit_amount: number } }[])[0];
          const id = `cs_custom_${++seq}`;
          const session = {
            id,
            url: `https://checkout.stripe.test/${id}`,
            status: "open",
            payment_status: "unpaid",
            mode: params.mode,
            metadata: params.metadata,
            client_reference_id: params.client_reference_id,
            currency: line.price_data.currency,
            amount_total: line.price_data.unit_amount,
            expires_at: params.expires_at,
            payment_intent: null,
            subscription: null,
          };
          sessions.set(id, session);
          return { ...session };
        },
        retrieve: async (id: string) => ({ ...sessions.get(id)! }),
        expire: async (id: string) => {
          expired.push(id);
          sessions.get(id)!.status = "expired";
          return { ...sessions.get(id)! };
        },
      },
    },
  } as unknown as Stripe;
  return { client, sessions, expired };
}
async function customLinkOrder(stub: ReturnType<typeof customLinkStripe>) {
  process.env.SIRAH_STRIPE_SECRET_KEY = "sk_test_synthetic";
  process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct_synthetic";
  process.env.SIRAH_ANNUAL_TERMS_JSON = JSON.stringify(approvedTestTerms);
  const input = sirahAdminCustomLinkSchema.parse({
    fullName: "Sponsored Test Student",
    email: `sirah-custom-${randomUUID()}@example.test`,
    plan: "ANNUAL",
    countryCode: "GB",
    amount: "150",
    sponsorLabel: "Synthetic sponsor",
  });
  const link = await createSirahAdminCustomLink(input, "admin:test-a", stub.client);
  return prisma.sirahOrder.findUniqueOrThrow({ where: { id: link.orderId } });
}
const backdate = (id: string) =>
  prisma.sirahOrder.update({
    where: { id },
    // Older than the maintenance sweep's 20-minute PROCESSING grace window.
    data: { updatedAt: new Date(Date.now() - 2 * 3600000) },
  });

test("an expired admin custom link keeps its agreed amount, method and terms and clears only the dead session", async () => {
  const stub = customLinkStripe();
  const issued = await customLinkOrder(stub);
  assert.equal(issued.paymentState, "PROCESSING");
  assert.equal(issued.amountMinor, 15000);
  assert.ok(issued.providerOrderId && issued.checkoutToken);
  // Stripe expires the unpaid session and delivers the signed event.
  stub.sessions.get(issued.providerOrderId!)!.status = "expired";
  await handleSirahStripeEvent(
    {
      id: "evt_custom_expired",
      type: "checkout.session.expired",
      data: { object: { ...stub.sessions.get(issued.providerOrderId!) } },
    } as unknown as Stripe.Event,
    stub.client,
  );
  const after = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: issued.id } });
  // Only the dead provider attempt is cleared...
  assert.equal(after.paymentState, "UNPAID");
  assert.equal(after.providerOrderId, null);
  assert.equal(after.checkoutToken, null);
  assert.equal(after.revision, issued.revision + 1);
  // ...the agreed price, route and terms survive (no catalog reprice).
  assert.equal(after.amountMinor, 15000);
  assert.equal(after.totalMinor, 15000);
  assert.equal(after.currency, "GBP");
  assert.equal(after.plan, "ANNUAL");
  assert.equal(after.method, "STRIPE");
  assert.equal(after.pricingVersion, ADMIN_CUSTOM_PRICING_VERSION);
  assert.deepEqual(after.terms, issued.terms);
  assert.deepEqual(after.discount, issued.discount);
  assert.equal(after.paidCount, 0);
  assert.equal(after.enrolmentState, "PENDING");
  assert.equal(
    await prisma.sirahAudit.count({
      where: { orderId: issued.id, action: "UNSETTLED_CHECKOUT_EXPIRED" },
    }),
    1,
  );
  assert.deepEqual(stub.expired, [], "an already-expired session is not re-expired");
});

test("the maintenance sweep never closes an open admin custom link early, and clears it once Stripe expires it", async () => {
  const stub = customLinkStripe();
  const issued = await customLinkOrder(stub);
  await backdate(issued.id);
  await maintainSirahOrders({ stripe: stub.client });
  const open = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: issued.id } });
  assert.deepEqual(stub.expired, [], "the open admin link was not expired");
  assert.equal(stub.sessions.get(issued.providerOrderId!)!.status, "open");
  assert.equal(open.paymentState, "PROCESSING");
  assert.equal(open.providerOrderId, issued.providerOrderId);
  assert.equal(open.checkoutToken, issued.checkoutToken);
  assert.equal(open.amountMinor, 15000);
  assert.equal(open.revision, issued.revision);
  // After Stripe itself expires the link, the next sweep clears it but keeps the price.
  stub.sessions.get(issued.providerOrderId!)!.status = "expired";
  await backdate(issued.id);
  await maintainSirahOrders({ stripe: stub.client });
  const cleared = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: issued.id } });
  assert.equal(cleared.paymentState, "UNPAID");
  assert.equal(cleared.providerOrderId, null);
  assert.equal(cleared.amountMinor, 15000);
  assert.equal(cleared.method, "STRIPE");
  assert.deepEqual(cleared.terms, issued.terms);
  assert.deepEqual(stub.expired, []);
});

test("EasyPaisa end to end: groups A and B migrate as flat agreed (never unknown method), pay in the LMS at their amount, approved once with no ledger row, and see their own EasyPaisa card", async () => {
  const groupA = await legacyStudent(1, "2250", "EASYPAISA");
  const groupB = await planActivatedStudent("2000", "EASYPAISA");

  // The cohort-cycle planner treats EasyPaisa like bank transfer / JazzCash.
  for (const { order } of [groupA, groupB]) {
    const moved = planCycleMove({ ...order, cycleFirstDueAt: null }, new Date(), DEFAULT_SIRAH_CYCLE);
    assert.doesNotMatch(moved.reason, /Unknown method/, order.reference);
  }
  assert.equal(planCycleMove({ ...groupA.order, cycleFirstDueAt: null }, new Date(), DEFAULT_SIRAH_CYCLE).outcome, "MOVE");

  const ids = [groupA.order.id, groupB.order.id];
  const dry = await migrateStandardMonthlyPlans({ orderIds: ids });
  assert.deepEqual(dry.counts, { flat: 2, staffManaged: 0, needsReview: 0, skipped: 0, applied: 0 });
  assert.deepEqual(dry.flatByGroup, { A: 1, B: 1 });
  assert.deepEqual(dry.flatByMethod, { EASYPAISA: 2 });
  for (const row of dry.rows) {
    assert.equal(row.classification, "flat", row.reference);
    assert.doesNotMatch(row.reason ?? "", /Unknown method/);
  }
  const applied = await migrateStandardMonthlyPlans({ apply: true, orderIds: ids });
  assert.equal(applied.counts.applied, 2);
  const a = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: groupA.order.id } });
  assert.deepEqual([a.method, a.amountMinor, a.paidCount], ["EASYPAISA", 225000, 1]);
  assert.deepEqual(await revenueOf(a.id), { received: 225000, ambiguous: 0 });

  // Group B pays its agreed 2,000 in the LMS by EasyPaisa.
  const b = groupB.order;
  const due = await bringDueIntoWindow(b.id);
  await payEarly(b.id, due.toISOString(), "#232323");
  const review = await publicSirahOrder(b.id, b.userId);
  assert.equal(review.amountMinor, 200000, "the LMS asks for the agreed amount");
  await approve(review, "easypaisa-in-app");
  const after = await prisma.sirahOrder.findUniqueOrThrow({ where: { id: b.id } });
  assert.deepEqual([after.method, after.paymentState, after.paidCount, after.paidMinor], ["EASYPAISA", "PAID", 3, 600000]);
  assert.equal(await prisma.sirahLedgerPayment.count({ where: { orderId: b.id } }), 2, "no ledger row for an in-app payment");
  const renewals = await prisma.sirahPaymentEvent.findMany({ where: { orderId: b.id, kind: "RENEWAL" } });
  assert.equal(renewals.filter((event) => event.provider === "EASYPAISA" && event.amountMinor === 200000 && !event.id.startsWith("admin-paid:ledger:")).length, 1, "approved once");
  assert.deepEqual(await revenueOf(b.id), { received: 600000, ambiguous: 0 }, "counted once");
  await assert.rejects(approve(await publicSirahOrder(b.id, b.userId), "easypaisa-in-app-again"));
  assert.equal((await prisma.sirahOrder.findUniqueOrThrow({ where: { id: b.id } })).paidCount, 3);

  // Every manual payer is shown the one receiving bank account.
  const jazz = await addMonthlyStudent("2000", "JAZZCASH");
  const accounts = async (orderId: string, userId: string) => (await publicSirahOrder(orderId, userId)).manualAccounts.map((account) => account.account);
  assert.deepEqual(await accounts(b.id, b.userId), ["SYNTHETIC-1"]);
  assert.deepEqual(await accounts(jazz.id, jazz.userId), ["SYNTHETIC-1"]);
});
