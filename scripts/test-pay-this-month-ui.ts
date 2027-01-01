/**
 * My account -> Payments, "Pay this month": which screen a due month shows.
 * A manual-method student (Meezan Bank / JazzCash / EasyPaisa) who owes the
 * current month with no staff payment plan gets the in-app receipt upload,
 * which posts to the existing evidence endpoint (pending review, staff
 * approve). Rendered to HTML. Run with:
 *   npm run test:pay-this-month-ui
 *
 * Mocks only: Next.js navigation is stubbed; no database, request or upload.
 */
import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import type { CurrentCycle, CurrentCycleInput } from "../lib/sirah/current-cycle";

// CSS modules map each class to its own name; plain stylesheets are empty.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }, filename: string) => void> };
Module._extensions[".css"] = (m, filename) => {
  m.exports = filename.endsWith(".module.css") ? new Proxy({}, { get: (_, key) => (key === "__esModule" ? false : String(key)) }) : {};
};
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
mock.module("next/navigation", { namedExports: { useRouter: () => router, usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() } });

let React: typeof import("react");
let renderToStaticMarkup: typeof import("react-dom/server").renderToStaticMarkup;
let ui: typeof import("../components/dashboard/pay-this-month");
let currentCycle: typeof import("../lib/sirah/current-cycle").currentCycle;
before(async () => {
  React = await import("react");
  ({ renderToStaticMarkup } = await import("react-dom/server"));
  ui = await import("../components/dashboard/pay-this-month");
  ({ currentCycle } = await import("../lib/sirah/current-cycle"));
});

type LiveOrder = import("../components/dashboard/pay-this-month").LiveOrder;

const pkt = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d) - 5 * 3600 * 1000);
const cycleFields = { cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: pkt(2026, 12, 7) };
// 10 December: the 7 December month is owed and access is in its grace days.
const now = pkt(2026, 12, 10);

/** The reported order: JazzCash, unpaid, this month due, no staff plan, first month paid, in grace. */
function reported(over: Partial<CurrentCycleInput> = {}): CurrentCycleInput {
  return {
    id: "order-1", plan: "MONTHLY", method: "JAZZCASH", paymentState: "UNPAID", enrolmentState: "ACTIVE", paidCount: 1, cancelled: false,
    hasBillingProfile: false, hasTerms: true, amountMinor: 300000, currency: "PKR", nextDueAt: pkt(2026, 12, 7), accessEndsAt: pkt(2026, 12, 16),
    cycle: cycleFields, ledger: null, ...over,
  };
}

/** What GET /api/sirah/orders/[id] returns for it (publicSirahOrder). */
function live(over: Partial<LiveOrder> = {}): LiveOrder {
  return {
    id: "order-1", reference: "SBC-TEST1", method: "JAZZCASH", revision: 4, paymentState: "UNPAID", amountMinor: 300000, currency: "PKR",
    methods: ["BANK_TRANSFER", "JAZZCASH"], manualEvidenceAllowed: true,
    manualAccounts: [{ method: "BANK_TRANSFER", service: "Example Bank", holder: "TGA", account: "SYNTHETIC-1", iban: null, qrUrl: "/api/sirah/manual-payment/qr?v=abc" }],
    manualNotice: "Pay into the bank account shown.",
    paymentSupportUrl: "https://wa.me/000", fullName: "Receipt Student", terms: { version: "TEST-MONTHLY-TERMS" }, ...over,
  };
}

function due(input: CurrentCycleInput) {
  const cycle = currentCycle(input, now);
  assert.ok(cycle?.state === "DUE", "the month is due");
  return cycle as Extract<CurrentCycle, { state: "DUE" }>;
}
const render = (cycle: Extract<CurrentCycle, { state: "DUE" }>, order: LiveOrder) =>
  renderToStaticMarkup(React.createElement(ui.DueCycleView, { cycle, order, loadError: null }));

const FALLBACK = "be taken here right now";
const WHATSAPP = "Send your receipt on WhatsApp";

test("the reported JazzCash order (unpaid, month due, no staff plan, in grace) renders the upload form", () => {
  const cycle = due(reported());
  assert.equal(cycle.route, "MANUAL");
  const html = render(cycle, live());
  assert.match(html, /<form/);
  assert.match(html, /type="file"/, "a receipt file input");
  assert.match(html, /accept="\.jpg,\.jpeg,\.png,\.webp,\.pdf"/, "receipt images or PDF (its token is posted as receiptToken once uploaded)");
  assert.match(html, /Submit receipt for verification/);
  assert.ok(!html.includes(FALLBACK), "not the fallback");
  assert.ok(!html.includes(WHATSAPP), "not the WhatsApp screen");
});

test("Meezan Bank, JazzCash and EasyPaisa: unpaid, rejected or failed, each renders the upload form", () => {
  for (const method of ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"])
    for (const paymentState of ["UNPAID", "REJECTED", "FAILED"]) {
      const html = render(due(reported({ method, paymentState })), live({ method, paymentState }));
      assert.match(html, /Submit receipt for verification/, `${method} ${paymentState}`);
      assert.match(html, /type="file"/, `${method} ${paymentState}`);
      // One receiving account, whichever manual method the order carries.
      for (const shown of ["Example Bank", "SYNTHETIC-1", "/api/sirah/manual-payment/qr?v=abc", "Pay into the bank account shown."])
        assert.ok(html.includes(shown), `${method} shows ${shown}`);
    }
});

test("no bank account saved yet: the student is told not to transfer, not shown an old account", () => {
  const html = render(due(reported()), live({ manualAccounts: [] }));
  assert.match(html, /contact payment support before sending any transfer/);
});

test("a card student is told the bank transfer notice is not for them, and sees no account", () => {
  const html = render(due(reported({ method: "STRIPE", hasBillingProfile: true, paymentState: "FAILED" })), live({ method: "STRIPE", manualEvidenceAllowed: false, manualAccounts: [] }));
  assert.match(html, /does not apply to you/);
  assert.ok(!html.includes("Example Bank") && !html.includes('type="file"'));
});

test("submitting posts to the existing evidence endpoint, which holds it for review", () => {
  // The form's submit handler sends exactly this request (evidenceRequest).
  // That endpoint (submitSirahEvidence) moves the order to AWAITING_REVIEW and
  // records no money; staff approval records the month
  // (scripts/test-sirah-lms-receipt-review.ts).
  // Only the receipt and the order's revision: nothing the student types.
  const data = new FormData();
  data.set("receiptToken", "upload-token-1");
  const request = ui.evidenceRequest(live(), data);
  assert.equal(request.url, "/api/sirah/orders/order-1/evidence");
  assert.equal(request.init.method, "POST");
  const body = request.init.body;
  assert.equal(body.get("receiptToken"), "upload-token-1");
  assert.deepEqual(JSON.parse(String(body.get("details"))), { revision: 4 });
  for (const field of ["acceptedTermsVersion", "earlyServiceRequested", "digitalContentConsented"]) assert.equal(body.get(field), null, field);
  const early = ui.evidenceRequest(live(), new FormData(), "2027-01-07T00:00:00.000Z");
  assert.deepEqual(JSON.parse(String(early.init.body.get("details"))), { revision: 4, cycleDueAt: "2027-01-07T00:00:00.000Z" });
});

test("the upload form asks only for the receipt", () => {
  const html = render(due(reported()), live());
  for (const name of ["payerName", "senderAccount", "transactionReference", "paymentDate", "amount", "note"])
    assert.ok(!html.includes(`name="${name}"`), `no ${name} field`);
  assert.ok(!html.includes('type="checkbox"'), "no confirmation checkboxes");
  assert.match(html, /Payment receipt \(JPG, PNG, WebP or PDF, max 4MB\)/);
  assert.match(html, /payment remarks/);
  assert.match(html, /Copy/, "the account card with Copy buttons");
});

test("a staff payment plan gets the receipt upload, never the WhatsApp screen", () => {
  for (const paymentState of ["PAID", "REJECTED"]) {
    const cycle = due(reported({ paymentState, hasTerms: false, ledger: [{ periodMonth: "2026-12", dueAt: pkt(2026, 12, 7), amountMinor: 300000, paidMinor: 0 }] }));
    assert.equal(cycle.route, "MANUAL");
    const html = render(cycle, live({ paymentState, planReceipts: true }));
    assert.match(html, /type="file"/, paymentState);
    assert.match(html, /Submit receipt for verification/);
    assert.match(html, /Example Bank/);
    assert.ok(!/whatsapp/i.test(html), "no WhatsApp text");
    assert.equal(html.includes("could not be verified"), paymentState === "REJECTED");
  }
});

test("no locked terms: payment support, not the fallback (the endpoint would refuse the receipt)", () => {
  const cycle = due(reported({ hasTerms: false }));
  assert.equal(cycle.route, "SUPPORT");
  const html = render(cycle, live({ manualEvidenceAllowed: false }));
  assert.match(html, new RegExp(WHATSAPP));
  assert.ok(!html.includes(FALLBACK));
});

test("only a manual method with locked terms or a plan, and UNPAID/REJECTED/FAILED reach the form; the rest get support", () => {
  for (const paymentState of ["UNPAID", "REJECTED", "FAILED"])
    assert.equal(ui.dueScreen("MANUAL", { paymentState, manualEvidenceAllowed: true, method: "JAZZCASH" }), "UPLOAD", paymentState);
  // The order changed after the page was built: support, never the old fallback.
  for (const paymentState of ["AWAITING_REVIEW", "PAID", "PROCESSING"])
    assert.equal(ui.dueScreen("MANUAL", { paymentState, manualEvidenceAllowed: true, method: "JAZZCASH" }), "SUPPORT", paymentState);
  assert.equal(ui.dueScreen("MANUAL", { paymentState: "UNPAID", manualEvidenceAllowed: false, method: "JAZZCASH" }), "SUPPORT", "no locked terms on the live order");
  assert.equal(ui.dueScreen("MANUAL", { paymentState: "UNPAID", manualEvidenceAllowed: true, method: null }), "SUPPORT", "no method");
  assert.equal(ui.dueScreen("SUPPORT", { paymentState: "UNPAID", manualEvidenceAllowed: true, method: "JAZZCASH" }), "SUPPORT", "server said support (no terms, no plan)");
  assert.equal(ui.dueScreen("CARD_UPDATE", { paymentState: "FAILED", manualEvidenceAllowed: false, method: "STRIPE" }), "CARD_UPDATE");
  for (const html of [
    render(due(reported()), live({ paymentState: "AWAITING_REVIEW" })),
    render(due(reported({ hasTerms: false })), live({ manualEvidenceAllowed: false })),
  ]) {
    assert.match(html, new RegExp(WHATSAPP));
    assert.ok(!html.includes(FALLBACK), "never the old fallback");
    assert.ok(!html.includes("<form"), "never the upload form");
  }
});
