/* LMS receipt upload, phase 1: a receipt-paying student's monthly fee on
 * Today (lib/today/fees.ts) over the existing "Pay this month" cycle, and the
 * existing evidence -> review -> approve path it links to.
 *   - an uploaded receipt is a pending review item, never a payment;
 *   - only staff approval records the month (RENEWAL event, paid count, cycle);
 *   - a rejected receipt leaves the order unpaid and can be sent again;
 *   - the tile is for Meezan Bank / JazzCash / EasyPaisa only: never card,
 *     PayPal or scholarship orders.
 * In-memory only: no database, payment provider, storage or email calls.
 *   npm run test:sirah-lms-receipt-review */
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
import { dueAfterPayments, type CycleFields } from "../lib/sirah/billing-cycle";
import { currentCycle, shownDueDate, type CurrentCycleInput } from "../lib/sirah/current-cycle";
import { sirahOrderReceivedMoney } from "../lib/sirah/course-revenue";
import { sirahEvidenceSchema } from "../lib/sirah/validation";
import { sirahReceiptEvidenceSchema } from "../lib/sirah/registration-payment";
import { studentFee } from "../lib/today/fees";
import { formatSirahMoney } from "../lib/sirah/catalog";
const PKR_3000 = formatSirahMoney(300000, "PKR");
installFakePrisma();

let add: typeof import("../services/sirah-admin-paid-registration.service");
let admin: typeof import("../services/sirah-admin.service");
let receipts: typeof import("../services/sirah-receipts.service");
before(async () => {
  add = await import("../services/sirah-admin-paid-registration.service");
  admin = await import("../services/sirah-admin.service");
  receipts = await import("../services/sirah-receipts.service");
});
const TERMS = "TEST-MONTHLY-TERMS";
const monthlyTerms = { version: TERMS, commitment: "c", cancellation: "c", refund: "r", access: "a", tax: "t", cancellationTiming: "IMMEDIATE", failedPaymentAccess: "KEEP", refundAccess: "REVOKE", refundBilling: "CANCEL" };
beforeEach(() => {
  tables.clear();
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(monthlyTerms);
});

type Order = Record<string, unknown> & CycleFields & {
  id: string; userId: string; revision: number; paidCount: number; paidMinor: number; amountMinor: number; currency: string;
  method: string; plan: string; paymentState: string; enrolmentState: string; nextBillingAt: Date | null;
};

async function addStudent(method: "BANK_TRANSFER" | "JAZZCASH" | "EASYPAISA", amount = "3000") {
  const paymentDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const { id } = await add.createAdminPaidRegistration(
    { fullName: "Receipt Student", email: `${randomUUID()}@example.test`, phone: "03001234567", country: "PK", cohort: "beyond-chronology-2026", plan: "MONTHLY", amount, method, paymentDate, scope: randomUUID() },
    "admin:test",
  );
  return table("sirahOrder").find((row) => row.id === id) as Order;
}

/** The month falls due, as the maintenance sweep marks it. */
function fallDue(order: Order) {
  order.paymentState = "UNPAID";
  order.revision += 1;
}

/** The student uploads a receipt from My account -> Pay this month, through the real evidence path. */
async function upload(order: Order, sha = randomUUID()) {
  const input = sirahEvidenceSchema.parse({
    revision: order.revision, method: order.method, route: "UPLOAD", payerName: "Receipt Student",
    transactionReference: `TX-${randomUUID()}`, paymentDate: new Date().toISOString().slice(0, 10), amount: String(order.amountMinor / 100),
  });
  const receipt = { data: new Uint8Array(0), filename: "receipt.pdf", mime: "application/pdf", sha256: sha, storageKey: `uploads/${randomUUID()}/receipt.pdf` };
  await receipts.submitSirahEvidence(order.id, order.userId, input, receipt, TERMS);
  return input.transactionReference!;
}

const act = (order: Order, action: "APPROVE" | "REJECT", extra: Record<string, unknown> = {}) =>
  admin.actOnSirahOrder({ action, orderId: order.id, revision: order.revision, ...(action === "APPROVE" ? { verifiedTransfer: true } : { note: "Unreadable receipt" }), ...extra } as Parameters<typeof admin.actOnSirahOrder>[0], "admin:test");

const events = (order: Order) => table("sirahPaymentEvent").filter((row) => row.orderId === order.id);
const ledgerRows = (order: Order) => table("sirahLedgerPayment").filter((row) => row.orderId === order.id);
const revenue = (order: Order) =>
  sirahOrderReceivedMoney(events(order) as Parameters<typeof sirahOrderReceivedMoney>[0], ledgerRows(order) as Parameters<typeof sirahOrderReceivedMoney>[1])
    .received.reduce((sum, item) => sum + item.amountMinor, 0);

/** What Today shows for this order (lib/sirah/student-cycles.ts builds the same input). */
function feeOf(order: Order, now = new Date()) {
  const cycle = { cycleBillingDay: order.cycleBillingDay, cycleGraceDay: order.cycleGraceDay, cycleFirstDueAt: order.cycleFirstDueAt };
  const result = currentCycle({
    id: order.id, plan: order.plan, method: order.method, paymentState: order.paymentState, enrolmentState: order.enrolmentState,
    paidCount: order.paidCount, cancelled: false, hasBillingProfile: false, hasTerms: order.terms != null, amountMinor: order.amountMinor, currency: order.currency,
    nextDueAt: shownDueDate({ plan: order.plan, paidCount: order.paidCount, cancelled: false, nextBillingAt: order.nextBillingAt, cycle }),
    accessEndsAt: null, cycle,
  }, now);
  return studentFee(result ? [result] : []);
}

test("an uploaded receipt is a pending review item, not a payment", async () => {
  const order = await addStudent("JAZZCASH");
  fallDue(order);
  assert.equal(feeOf(order)?.state, "due");
  const before = { paidCount: order.paidCount, paidMinor: order.paidMinor, nextBillingAt: order.nextBillingAt, events: events(order).length, ledger: ledgerRows(order).length, revenue: revenue(order) };

  await upload(order);

  // Needs attention lists paymentState AWAITING_REVIEW (sirahAdminOrderWhere).
  assert.equal(order.paymentState, "AWAITING_REVIEW");
  assert.equal(order.paidCount, before.paidCount, "no month counted");
  assert.equal(order.paidMinor, before.paidMinor);
  assert.equal(order.nextBillingAt, before.nextBillingAt, "the cycle does not move");
  assert.equal(events(order).length, before.events, "no payment event");
  assert.equal(ledgerRows(order).length, before.ledger, "no ledger row");
  assert.equal(revenue(order), before.revenue, "revenue unchanged");
  const stored = table("sirahReceipt").filter((row) => row.orderId === order.id);
  assert.equal(stored.length, 1, "the receipt is attached to the order for staff to view");
  assert.equal(stored[0].revision, order.revision);
  assert.ok(table("sirahAudit").some((row) => row.orderId === order.id && row.action === "EVIDENCE_SUBMITTED"));
  assert.deepEqual(feeOf(order), { state: "pending", month: (feeOf(order) as { month: string }).month, amount: PKR_3000 });

  // A second receipt while one is in review is refused: nothing piles up.
  await assert.rejects(() => upload(order), /already being reviewed/);
  assert.equal(table("sirahReceipt").filter((row) => row.orderId === order.id).length, 1);
});

test("staff approval records the month exactly like a manually recorded payment", async () => {
  const order = await addStudent("BANK_TRANSFER");
  fallDue(order);
  const reference = await upload(order);
  const paidBefore = order.paidCount;
  await act(order, "APPROVE", { transactionReference: reference });
  assert.equal(order.paymentState, "PAID");
  assert.equal(order.enrolmentState, "ACTIVE");
  assert.equal(order.paidCount, paidBefore + 1);
  assert.equal(order.paidMinor, 300000 * 2);
  assert.equal(order.nextBillingAt?.toISOString(), dueAfterPayments(order, order.paidCount)?.toISOString(), "billing cycle advanced");
  assert.deepEqual(events(order).map((row) => [row.kind, row.amountMinor]), [["FIRST", 300000], ["RENEWAL", 300000]]);
  assert.equal(revenue(order), 600000);
  assert.equal(feeOf(order)?.state, "paid");
});

test("a rejected receipt leaves the order unpaid and the student can upload again", async () => {
  const order = await addStudent("EASYPAISA");
  fallDue(order);
  await upload(order);
  const paidBefore = order.paidCount;
  await act(order, "REJECT");
  assert.equal(order.paymentState, "REJECTED");
  assert.equal(order.paidCount, paidBefore);
  assert.equal(events(order).length, 1, "only the first payment");
  const fee = feeOf(order);
  assert.ok(fee?.state === "due" && fee.rejected && fee.action === "upload");
  await upload(order);
  assert.equal(order.paymentState, "AWAITING_REVIEW");
  assert.equal(order.paidCount, paidBefore);
});

// ── Receipt only: Pay this month sends the file and nothing typed ─────────

/** What Pay this month sends now: the receipt, the order's revision, no
 * sender details, amount, terms version or consent flags. */
async function uploadReceiptOnly(order: Order, details: Record<string, unknown> = { revision: order.revision }) {
  const input = sirahReceiptEvidenceSchema.parse(details);
  const receipt = { data: new Uint8Array(0), filename: "receipt.pdf", mime: "application/pdf", sha256: randomUUID(), storageKey: `uploads/${randomUUID()}/receipt.pdf` };
  return receipts.submitSirahEvidence(order.id, order.userId, input, receipt);
}
const lastEvidence = (order: Order) =>
  table("sirahAudit").filter((row) => row.orderId === order.id && row.action === "EVIDENCE_SUBMITTED").at(-1)?.detail as Record<string, unknown>;

test("the receipt alone is enough: pending review, amount from the order, no money recorded", async () => {
  for (const details of [undefined, {}]) {
    const order = await addStudent("JAZZCASH");
    fallDue(order);
    const before = { paidCount: order.paidCount, paidMinor: order.paidMinor, events: events(order).length, revenue: revenue(order) };
    await uploadReceiptOnly(order, details);
    assert.equal(order.paymentState, "AWAITING_REVIEW");
    assert.equal(order.paidCount, before.paidCount);
    assert.equal(order.paidMinor, before.paidMinor);
    assert.equal(events(order).length, before.events, "no payment event");
    assert.equal(revenue(order), before.revenue);
    const detail = lastEvidence(order);
    assert.equal(detail.claimedAmountMinor, order.amountMinor, "the order's current due, not a typed amount");
    assert.equal(detail.termsVersion, TERMS, "the order's locked terms");
    assert.equal(detail.route, "UPLOAD");
    assert.equal(detail.payerName, null);
    assert.equal(detail.transactionReference, null);
    assert.equal(table("sirahReceipt").filter((row) => row.orderId === order.id).length, 1);
  }
});

test("a receipt-only month is approved and recorded exactly as before", async () => {
  const order = await addStudent("BANK_TRANSFER");
  fallDue(order);
  await uploadReceiptOnly(order);
  await act(order, "APPROVE");
  assert.equal(order.paymentState, "PAID");
  assert.deepEqual(events(order).map((row) => [row.kind, row.amountMinor]), [["FIRST", 300000], ["RENEWAL", 300000]]);
  assert.equal(revenue(order), 600000);
});

test("receipt only keeps every guard: state, method, terms, stale revision", async () => {
  const paid = await addStudent("EASYPAISA");
  await assert.rejects(() => uploadReceiptOnly(paid), /already being reviewed/, "a PAID month is not taken");
  const order = await addStudent("JAZZCASH");
  fallDue(order);
  await assert.rejects(() => uploadReceiptOnly(order, { revision: order.revision - 1 }), /already being reviewed/, "stale page");
  await assert.rejects(() => uploadReceiptOnly(order, { method: "BANK_TRANSFER" }), /does not match/);
  await assert.rejects(
    () => receipts.submitSirahEvidence(order.id, order.userId, sirahReceiptEvidenceSchema.parse({}), { data: new Uint8Array(0), filename: "r.pdf", mime: "application/pdf", sha256: randomUUID(), storageKey: `uploads/${randomUUID()}/r.pdf` }, "OTHER-VERSION"),
    /locked payment terms/,
    "a sent terms version must still match",
  );
  const card = order as Order & { method: string };
  card.method = "STRIPE";
  await assert.rejects(() => uploadReceiptOnly(card), /does not match/, "never a card order");
  card.method = "JAZZCASH";
  (order as Record<string, unknown>).terms = null;
  await assert.rejects(() => uploadReceiptOnly(order), /locked payment terms/, "locked terms still required");
  assert.equal(order.paymentState, "UNPAID");
  assert.equal(table("sirahReceipt").filter((row) => row.orderId === order.id).length, 0);
});

test("consents: a later month reuses the record; a first payment still needs them", async () => {
  const consentTerms = { ...monthlyTerms, earlyServiceRequestText: "Start my service now.", digitalContentConsentText: "Recordings consent." };
  // A later month with the first payment's consents on record: carried forward.
  const carried = await addStudent("JAZZCASH");
  (carried as Record<string, unknown>).terms = consentTerms;
  fallDue(carried);
  const prior = { id: randomUUID(), orderId: carried.id, action: "TERMS_ACCEPTED", actor: "student:x", createdAt: new Date(), detail: { version: TERMS, earlyServiceRequested: true, digitalContentConsented: true } };
  table("sirahAudit").push(prior);
  await uploadReceiptOnly(carried);
  assert.equal(carried.paymentState, "AWAITING_REVIEW");
  const detail = lastEvidence(carried);
  assert.equal(detail.earlyServiceRequested, true);
  assert.equal(detail.digitalContentConsented, true);
  assert.equal(detail.accessConsentsFrom, prior.id);

  // A first payment (nothing paid yet) with no consents sent or on record is refused.
  const first = await addStudent("BANK_TRANSFER");
  (first as Record<string, unknown>).terms = consentTerms;
  fallDue(first);
  first.paidCount = 0;
  await assert.rejects(() => uploadReceiptOnly(first), /separate service-start/);
  // Consents the student does send are still checked.
  await assert.rejects(
    () => receipts.submitSirahEvidence(first.id, first.userId, sirahReceiptEvidenceSchema.parse({}), { data: new Uint8Array(0), filename: "r.pdf", mime: "application/pdf", sha256: randomUUID(), storageKey: `uploads/${randomUUID()}/r.pdf` }, TERMS, {}),
    /separate service-start/,
  );
  assert.equal(first.paymentState, "UNPAID");
});

// ── Visibility: receipt payers only ────────────────────────────────────────

const now = new Date("2026-12-14T12:00:00Z");
const cycleFields: CycleFields = { cycleBillingDay: 7, cycleGraceDay: 14, cycleFirstDueAt: new Date("2026-12-07T00:00:00Z") };
function input(over: Partial<CurrentCycleInput>): CurrentCycleInput {
  return {
    id: randomUUID(), plan: "MONTHLY", method: "JAZZCASH", paymentState: "UNPAID", enrolmentState: "ACTIVE", paidCount: 1, cancelled: false,
    hasBillingProfile: false, hasTerms: true, amountMinor: 300000, currency: "PKR", nextDueAt: new Date("2026-12-07T00:00:00Z"), accessEndsAt: null, cycle: cycleFields, ...over,
  };
}
const fee = (over: Partial<CurrentCycleInput>) => {
  const cycle = currentCycle(input(over), now);
  return studentFee(cycle ? [cycle] : []);
};

test("Meezan Bank, JazzCash and EasyPaisa students see their fee", () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]) {
    const due = fee({ method });
    assert.ok(due?.state === "due", method);
    assert.equal(due.amount, PKR_3000);
    assert.equal(due.due, "7 Dec");
    assert.equal(due.action, "upload");
    assert.equal(fee({ method, paymentState: "AWAITING_REVIEW" })?.state, "pending", method);
    const paid = fee({ method, paymentState: "PAID", nextDueAt: new Date("2027-01-07T00:00:00Z") });
    assert.ok(paid?.state === "paid" && paid.nextDue === "7 Jan", method);
  }
});

test("card and PayPal students never see it: they are charged automatically", () => {
  for (const method of ["STRIPE", "PAYPAL"]) {
    for (const paymentState of ["PAID", "FAILED", "UNPAID", "AWAITING_REVIEW", "PROCESSING"])
      for (const hasBillingProfile of [true, false])
        assert.equal(fee({ method, paymentState, hasBillingProfile }), null, `${method} ${paymentState} ${hasBillingProfile}`);
  }
});

test("scholarship and other non-monthly orders never see it", () => {
  // Scholarship orders: ANNUAL, no payment method (sirah-scholarship-application.service).
  for (const paymentState of ["PAID", "UNPAID"])
    for (const amountMinor of [0, 150000]) assert.equal(fee({ plan: "ANNUAL", method: null, paymentState, amountMinor }), null);
  assert.equal(fee({ plan: "ANNUAL", method: "BANK_TRANSFER", paymentState: "PAID" }), null, "paid in full");
  assert.equal(fee({ method: null }), null, "no method");
  assert.equal(fee({ paidCount: 0 }), null, "first payment belongs to registration");
  assert.equal(fee({ cancelled: true }), null);
});

test("the first manual order wins when a student also has a card order", () => {
  const card = currentCycle(input({ method: "STRIPE", hasBillingProfile: true, paymentState: "PAID" }), now)!;
  const manual = currentCycle(input({ method: "BANK_TRANSFER", paymentState: "AWAITING_REVIEW" }), now)!;
  assert.equal(studentFee([card, manual])?.state, "pending");
  assert.equal(studentFee([card]), null);
});
