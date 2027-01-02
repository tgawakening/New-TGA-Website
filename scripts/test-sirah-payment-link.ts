/* "Send payment link (WhatsApp)": the wa.me link and its message, who may send
 * and what is recorded, the sent / not-sent filter, and where the student's
 * link leads. In-memory database, no network.
 *   npm run test:sirah-payment-link */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { before, beforeEach, mock } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { installFakePrisma, table, tables, defaults, type Row } from "./fixtures/fake-prisma";
import {
  DEFAULT_CARD_PAYMENT_LINK_MESSAGE, DEFAULT_PAYMENT_LINK_MESSAGE, fillPaymentLinkMessage, parsePaymentLinkMessage, paymentLinkText, whatsappDigits,
} from "../lib/sirah/payment-link";

const base = "https://tga.example";
const TOKEN = "isolated-super-admin-token";
for (const key of Object.keys(process.env)) if (key.startsWith("SIRAH_") || key.startsWith("ADMIN_")) delete process.env[key];
Object.assign(process.env, {
  NEXT_PUBLIC_APP_URL: base, ADMIN_DASHBOARD_EMAIL: "owner@tga.example", ADMIN_DASHBOARD_PASSWORD: "owner-test-password",
  ADMIN_DASHBOARD_SECRET: "isolated-admin-test-secret", ADMIN_API_TOKEN: TOKEN, SIRAH_STRIPE_ACCOUNT_ID: "acct_test",
});
installFakePrisma();
mock.module("server-only", { namedExports: {} });
mock.module("next/headers", { namedExports: { cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() } });
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }) => void> };
Module._extensions[".css"] = (m) => { m.exports = new Proxy({}, { get: (_, key) => (key === "__esModule" ? false : String(key)) }); };

type Handler = (request: Request) => Promise<Response>;
let markSent: Handler, messageGet: Handler, messagePost: Handler;
let admin: typeof import("../services/sirah-admin.service");
let service: typeof import("../services/sirah-payment-link.service");
let createSession: typeof import("../lib/auth/session").createSession;
let monthStart: Date, feeMonth = "", SLUG = "";
before(async () => {
  ({ POST: markSent } = await import("../app/api/admin/sirah/payment-link/route"));
  ({ GET: messageGet, POST: messagePost } = await import("../app/api/admin/sirah/payment-link/message/route"));
  admin = await import("../services/sirah-admin.service");
  service = await import("../services/sirah-payment-link.service");
  ({ createSession } = await import("../lib/auth/session"));
  ({ SIRAH_SLUG: SLUG } = await import("../lib/sirah/catalog"));
  ({ start: monthStart } = await (await import("../services/sirah-cohort.service")).currentSirahBillingMonth());
  feeMonth = (await import("../lib/sirah/billing-cycle")).feeMonthWindow(new Date(), await (await import("../services/sirah-cohort.service")).publicSirahCohort()).monthName;
});
let courseId = "";
beforeEach(() => { tables.clear(); courseId = randomUUID(); table("course").push({ id: courseId, slug: SLUG }); });

function person(role = "STUDENT", fullName = "Aisha & Khan") {
  const row = { id: randomUUID(), email: `${randomUUID()}@example.test`, fullName, role, status: "ACTIVE", passwordHash: "x", createdAt: new Date(), updatedAt: new Date() };
  table("user").push(row);
  return row;
}
function order(overrides: Row = {}) {
  const row: Row = {
    ...defaults.sirahOrder, id: randomUUID(), userId: person().id, courseId, batchCode: "b", reference: `SIRAH-${randomUUID()}`,
    phoneE164: "+923001234567", countryCode: "PK", countryName: "Pakistan", marketCode: "PK", plan: "MONTHLY", method: "BANK_TRANSFER",
    currency: "PKR", amountMinor: 350000, totalMinor: 4200000, pricingVersion: "v", paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1,
    paymentLinkSentAt: null, paymentLinkSentBy: null, createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
  table("sirahOrder").push(row);
  return row as Row & { id: string; userId: string; reference: string };
}
type As = { session?: string; superAdmin?: boolean; origin?: string };
function req(path: string, as: As, body?: unknown) {
  const headers: Record<string, string> = { origin: as.origin ?? base, "content-type": "application/json" };
  if (as.session) headers.cookie = `ga_session=${as.session}`;
  if (as.superAdmin) headers["x-admin-token"] = TOKEN;
  return new Request(base + path, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const list = async (query = "") => (await admin.listSirahAdmin(new URLSearchParams(query))).rows;
const textOf = (href: string) => new URL(href).searchParams.get("text")!;

test("the message: placeholders are filled once, and wording without {link} or with an unknown one is refused", () => {
  assert.equal(fillPaymentLinkMessage("{name} {month} {link} {name}", { name: "{link}", month: "May", link: "L" }), "{link} May L {link}");
  for (const text of [DEFAULT_PAYMENT_LINK_MESSAGE, DEFAULT_CARD_PAYMENT_LINK_MESSAGE]) assert.equal(parsePaymentLinkMessage(text, "message"), text);
  for (const bad of ["", "Hello {name}", "{link} {amount}", `{link}${"x".repeat(1000)}`, null]) assert.throws(() => parsePaymentLinkMessage(bad, "message"));
});

test("the number is digits only, and only from a full international number", () => {
  assert.equal(whatsappDigits("+92 300 1234567"), "923001234567");
  for (const bad of ["", "03001234567", "+0300123", "+12", "+44abc"]) assert.equal(whatsappDigits(bad), null, bad);
});

test("each student's link opens their own chat with the default text, encoded, and their own payment page", async () => {
  const manual = order();
  const [row] = await list();
  const href = row.paymentLink!.href!;
  assert.ok(href.startsWith("https://wa.me/923001234567?text="));
  assert.ok(!/[\s&]/.test(href.split("?text=")[1]), "fully encoded");
  assert.equal(textOf(href), `Assalamu alaikum wa rahmatullahi wa barakatuh Aisha & Khan, here is your payment link for the ${feeMonth} fee: ${base}/seerah/pay/${manual.id}. Please pay into the bank account shown, then upload your receipt on your dashboard — it is approved within 24 hours, no need to send it on WhatsApp. JazakAllah khair.`);
  assert.equal(paymentLinkText(href), textOf(href), "Copy message copies the sent text");
  assert.equal((await list())[0].paymentLink!.href, href, "stable");
});

test("card students are never told to pay by bank; scholarships, leavers and unusable numbers get no link", async () => {
  const { SCHOLARSHIP_ORDER_VERSION } = await import("../lib/sirah/scholarship-application");
  const card = order({ method: "STRIPE" });
  const free = order({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 });
  const left = order({ enrolmentState: "CANCELLED", cancelledAt: new Date(), leftType: "LEFT_BY_CHOICE" });
  const phone = order({ phoneE164: "" });
  const rows = new Map((await list()).map((row) => [row.id, row.paymentLink]));
  assert.doesNotMatch(textOf(rows.get(card.id)!.href!), /pay into the bank/);
  assert.equal(rows.get(free.id), null);
  assert.equal(rows.get(left.id), null);
  assert.deepEqual(rows.get(phone.id), { href: null });
  for (const refused of [free, left, phone]) {
    assert.equal((await markSent(req("/x", { superAdmin: true }, { orderId: refused.id }))).status, 409);
    assert.equal(refused.paymentLinkSentAt, null);
  }
});

test("clicking records who and when, in the student's history, and changes nothing else", async () => {
  const row = order();
  const earlier = { ...row };
  const response = await markSent(req("/x", { superAdmin: true }, { orderId: row.id }));
  assert.equal(response.status, 200);
  assert.ok(row.paymentLinkSentAt instanceof Date);
  assert.equal(row.paymentLinkSentBy, (await response.json()).paymentLinkSentBy);
  assert.ok(row.paymentLinkSentBy);
  for (const key of Object.keys(earlier)) if (!["paymentLinkSentAt", "paymentLinkSentBy", "updatedAt"].includes(key)) assert.deepEqual(row[key], earlier[key], key);
  await markSent(req("/x", { superAdmin: true }, { orderId: row.id }));
  assert.equal(table("sirahAudit").filter((entry) => entry.action === "PAYMENT_LINK_SENT").length, 2, "a resend is kept too");
  assert.equal(table("moderationAuditLog").length, 2);
});

test("Managers may send a link, recorded as theirs; only full admins edit the message; nobody else does either", async () => {
  const row = order();
  for (const role of ["SIRAH_VIEWER", "STUDENT", "SIRAH_REVIEWER"]) {
    const staff = person(role);
    const as = { session: await createSession(staff.id, 12) as unknown as string };
    const manager = role === "SIRAH_REVIEWER";
    assert.equal((await markSent(req("/x", as, { orderId: row.id }))).status, manager ? 200 : 403, role);
    assert.equal(row.paymentLinkSentBy, manager ? staff.email : null, role);
    assert.equal((await messageGet(req("/x", as))).status, 401, role);
    assert.equal((await messagePost(req("/x", as, { revision: 0, message: "{link}", cardMessage: "{link}" }))).status, 401, role);
  }
  assert.equal((await markSent(req("/x", { superAdmin: true, origin: "https://evil.example" }, { orderId: row.id }))).status, 403);
  assert.equal((await markSent(req("/x", { superAdmin: true }, { orderId: "nope" }))).status, 404);
  assert.equal(table("sirahAudit").filter((entry) => entry.action === "PAYMENT_LINK_SENT").length, 1);
});

test("the filter: sent counts for the current fee month only, and not-sent lists just those still to contact", async () => {
  const sent = order({ paymentLinkSentAt: new Date(monthStart), paymentLinkSentBy: "a" });
  const lastMonth = order({ paymentLinkSentAt: new Date(monthStart.getTime() - 1), paymentLinkSentBy: "a" });
  const never = order();
  order({ enrolmentState: "CANCELLED", cancelledAt: new Date(), leftType: "LEFT_BY_CHOICE" });
  assert.deepEqual((await list("linkSent=SENT")).map((row) => row.id), [sent.id]);
  assert.deepEqual((await list("linkSent=NOT_SENT")).map((row) => row.id).sort(), [lastMonth.id, never.id].sort());
  assert.deepEqual((await list(`linkSent=NOT_SENT&q=${never.reference}`)).map((row) => row.id), [never.id], "combines with search");
  await assert.rejects(list("linkSent=MAYBE"), /payment link status/);
});

test("an edited message is used for the next link, is audited, and a stale form cannot overwrite it", async () => {
  order();
  const body = { revision: 0, message: "Salam {name}: {link}", cardMessage: "Card {link}" };
  assert.equal((await messagePost(req("/x", { superAdmin: true }, body))).status, 200);
  assert.match(textOf((await list())[0].paymentLink!.href!), /^Salam Aisha & Khan: https:/);
  assert.equal((await messagePost(req("/x", { superAdmin: true }, body))).status, 409);
  assert.equal((await messagePost(req("/x", { superAdmin: true }, { ...body, revision: 1, message: "no link" }))).status, 400);
  assert.equal(table("moderationAuditLog").filter((entry) => entry.action === "PAYMENT_LINK_MESSAGE_SAVED").length, 1);
});

test("the student's link leads to the right page, only for its owner", async () => {
  const first = order({ paidCount: 0, paymentState: "UNPAID", enrolmentState: "PENDING" });
  const monthly = order();
  assert.equal(await service.paymentLinkDestination(first.id, first.userId), `/seerah/register?order=${first.id}`);
  assert.equal(await service.paymentLinkDestination(monthly.id, monthly.userId), "/dashboard#payments");
  assert.equal(await service.paymentLinkDestination(monthly.id, first.userId), null);
});

test("an open card link staff issued is reused; a closed or foreign one is not", async () => {
  const { ADMIN_CUSTOM_PRICING_VERSION } = await import("../lib/sirah/admin-custom");
  const row = order({ method: "STRIPE", pricingVersion: ADMIN_CUSTOM_PRICING_VERSION, paymentState: "PROCESSING", enrolmentState: "PENDING", paidCount: 0, providerOrderId: "cs_1", checkoutToken: "tok" });
  const session = { id: "cs_1", status: "open", url: "https://checkout.stripe.com/c/pay/cs_1", metadata: { sirahOrderId: row.id, checkoutToken: "tok" } };
  const stripe = (change = {}) => ({ accounts: { retrieve: async () => ({ id: "acct_test" }) }, checkout: { sessions: { retrieve: async () => ({ ...session, ...change }) } } }) as never;
  const page = `/seerah/register?order=${row.id}`;
  assert.equal(await service.paymentLinkDestination(row.id, row.userId, stripe()), session.url);
  assert.equal(await service.paymentLinkDestination(row.id, row.userId, stripe({ status: "expired" })), page);
  assert.equal(await service.paymentLinkDestination(row.id, row.userId, stripe({ metadata: { sirahOrderId: "other", checkoutToken: "tok" } })), page);
  assert.equal(await service.paymentLinkDestination(row.id, row.userId, { accounts: { retrieve: async () => { throw new Error("down"); } } } as never), page, "Stripe being down never breaks the link");
});

test("the list cell: a new-tab link, a tick with the date, sender on hover, and no button for staff who cannot send", async () => {
  const { PaymentLinkCell } = await import("../components/sirah/admin-payment-link");
  const render = (props: object, canSend = true) => renderToStaticMarkup(React.createElement(PaymentLinkCell, {
    monthStart: new Date("2027-01-06T19:00:00Z"), canSend, onSend: () => {},
    student: { paymentLink: { href: "https://wa.me/923001234567?text=x" }, paymentLinkPaid: null, paymentLinkSentAt: null, paymentLinkSentBy: null, ...props },
  }));
  assert.match(render({}), /href="https:\/\/wa\.me\/923001234567\?text=x" target="_blank" rel="noopener noreferrer"/);
  const sent = { paymentLinkSentAt: "2027-01-08T09:00:00Z", paymentLinkSentBy: "staff@tga.example" };
  assert.match(render(sent), /title="Sent 8 Jan 2027[^"]* by staff@tga\.example"[^>]*>✓ Link sent 8 Jan 2027/);
  assert.match(render({ ...sent, paymentLinkSentAt: "2026-12-20T09:00:00Z" }), /Last sent 20 Dec 2026/);
  assert.doesNotMatch(render(sent, false), /wa\.me/);
  assert.match(render({ paymentLink: { href: null } }), /No valid WhatsApp number/);
  assert.match(render({}), /Send payment link \(WhatsApp\)[^]*Copy message/);
  assert.doesNotMatch(render(sent, false), /Copy message/);
  const paid = render({ paymentLinkPaid: "Jan paid" });
  assert.match(paid, /Jan paid/);
  assert.doesNotMatch(paid, /wa\.me|Copy message/);
});

test("the link is for the month due this calendar month: January from 1 January, before the 7th", async () => {
  const { feeMonthWindow } = await import("../lib/sirah/billing-cycle");
  const at = (day: string) => feeMonthWindow(new Date(`${day}+05:00`), { billingDay: 7, graceDay: 15 }).monthName;
  assert.deepEqual(["2026-12-31T23:59:59", "2027-01-01T00:00:00", "2027-01-07T00:00:00", "2027-01-31T23:59:59", "2027-02-01T00:00:00"].map(at), ["December", "January", "January", "January", "February"]);
});

test("who has paid January: finance's rule for monthly and card students, plus plan and full-plan students", async () => {
  const { sirahPaymentLinkMonth } = await import("../services/sirah-paid-through.service");
  const { financeMonthCollected } = await import("../services/finance.service");
  const now = new Date("2027-01-02T12:00:00+05:00"), started = new Date("2026-11-20T10:00:00+05:00");
  const pay = (row: { id: string }, ...days: string[]) => days.forEach((day, i) => table("sirahPaymentEvent").push({
    id: randomUUID(), orderId: row.id, kind: i ? "RENEWAL" : "FIRST", provider: "BANK_TRANSFER", amountMinor: 350000, currency: "PKR", createdAt: new Date(`${day}T10:00:00+05:00`),
  }));
  const student = (change: Row, ...days: string[]) => { const row = order({ programmeStart: started, partnerCode: null, isTest: false, excludedAt: null, paidCount: days.length, ...change }); pay(row, ...days); return row.id; };
  const early = student({}, "2026-11-20", "2026-12-07", "2026-12-30");
  const card = student({ method: "STRIPE", providerSubscriptionId: "sub_1" }, "2026-11-20", "2026-12-07", "2027-01-01");
  const december = student({}, "2026-11-20", "2026-12-07");
  const cardFailed = student({ method: "STRIPE", providerSubscriptionId: "sub_2", paymentState: "FAILED" }, "2026-11-20", "2026-12-07");
  const fullPlan = student({ plan: "ANNUAL" }, "2026-11-20");
  const unpaidFull = student({ plan: "ANNUAL", paymentState: "UNPAID", enrolmentState: "PENDING" });
  const plan = (paidMinor: number) => {
    const id = student({}), planId = randomUUID(), periodId = randomUUID();
    table("sirahPaymentPlan").push({ id: planId, orderId: id, firstDueAt: new Date("2026-12-07T00:00:00Z"), billingDay: 7, monthlyMinor: 350000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
    table("sirahPaymentPeriod").push({ id: periodId, planId, periodMonth: "2027-01", dueAt: new Date("2027-01-07T00:00:00Z"), amountMinor: 350000, arrearsPartMinor: 0 });
    table("sirahLedgerPayment").push({ id: randomUUID(), orderId: id, periodId, amountMinor: paidMinor, currency: "PKR", method: "BANK", receivedAt: now });
    return id;
  };
  const planPaid = plan(350000), planPart = plan(100000);

  const rows = table("sirahOrder").map((row) => ({ ...row, events: table("sirahPaymentEvent").filter((event) => event.orderId === row.id) }));
  const { monthName: month, paidIds } = await sirahPaymentLinkMonth(rows as never, now);
  assert.equal(month, "January");
  assert.deepEqual([...paidIds].sort(), [early, card, fullPlan, planPaid].sort());
  for (const id of [december, cardFailed, unpaidFull, planPart]) assert.ok(!paidIds.has(id));
  const collected = await financeMonthCollected({ key: "2027-01", cycle: { billingDay: 7, graceDay: 15 } }, { PKR: 380 } as never);
  assert.equal(collected.students, 2, "finance counts the same monthly and card students");
});

test("the list marks a student who has paid the link's month, and nobody else", async () => {
  const { publicSirahCohort } = await import("../services/sirah-cohort.service");
  const { feeMonthWindow } = await import("../lib/sirah/billing-cycle");
  const { start, monthName: month } = feeMonthWindow(new Date(), await publicSirahCohort());
  const paid = order({ programmeStart: start }), owing = order();
  table("sirahPaymentEvent").push({ id: "e", orderId: paid.id, kind: "FIRST", provider: "STRIPE", amountMinor: 1, currency: "PKR", createdAt: start });
  const marks = new Map((await list()).map((row) => [row.id, row.paymentLinkPaid]));
  assert.equal(marks.get(paid.id), `${month.slice(0, 3)} paid`);
  assert.equal(marks.get(owing.id), null);
});
