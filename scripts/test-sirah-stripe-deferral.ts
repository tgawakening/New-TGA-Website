/* The Stripe double-charge guard (lib/sirah/stripe-deferral.ts and
 * services/sirah-stripe-deferral.service.ts): a student who pays a month
 * another way is not charged for that month by their card as well.
 * In-memory database and a small Stripe that really bills month by month.
 *   npm run test:sirah-stripe-deferral */
import assert from "node:assert/strict";
import { before, beforeEach, mock, test } from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { addChargeMonths, chargeMonth, monthEndingAt, planDeferral } from "../lib/sirah/stripe-deferral";

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
class TestError extends Error { constructor(message: string, public status = 400) { super(message); } }
/** 00:00 Pakistan time. */
const pkt = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d) - 5 * 3600 * 1000);
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

type Audit = { id: string; orderId: string; actor: string; action: string; detail: Record<string, unknown>; createdAt: Date };
type Where = { id?: string | { startsWith?: string; in?: string[] }; orderId?: string; action?: string };
let audits: Audit[] = [];
let order: { id: string; method: string; providerSubscriptionId: string | null; cancelledAt: Date | null; nextBillingAt: Date | null };
let failAuditWrite: string | null = null;
const notices: string[] = [];
const matches = (row: Audit, where: Where) =>
  (!where.orderId || row.orderId === where.orderId) && (!where.action || row.action === where.action) &&
  (typeof where.id !== "object" || ((!where.id.startsWith || row.id.startsWith(where.id.startsWith)) && (!where.id.in || where.id.in.includes(row.id))));
const db = {
  sirahAudit: {
    create: async ({ data }: { data: Omit<Audit, "createdAt"> }) => {
      if (failAuditWrite === data.action) { failAuditWrite = null; throw new Error("database went away"); }
      assert.ok(!audits.some((row) => row.id === data.id), "audit ids are unique");
      audits.push({ ...data, detail: JSON.parse(JSON.stringify(data.detail)), createdAt: new Date() });
    },
    findMany: async ({ where }: { where: Where }) => audits.filter((row) => matches(row, where)),
    findUnique: async ({ where }: { where: { id: string } }) => audits.find((row) => row.id === where.id) ?? null,
  },
  sirahOrder: {
    findUniqueOrThrow: async () => ({ ...order }),
    updateMany: async ({ data }: { data: Partial<typeof order> }) => { Object.assign(order, data); return { count: 1 }; },
  },
  $queryRaw: async () => [{ id: "order-a" }],
  // One at a time and all or nothing, as the order's row lock makes the real one.
  $transaction: (() => {
    let tail: Promise<unknown> = Promise.resolve();
    return <T>(work: (tx: unknown) => Promise<T>) => {
      const run = tail.then(async () => {
        const saved = [...audits], savedOrder = { ...order };
        try { return await work(db); } catch (error) { audits = saved; order = savedOrder; throw error; }
      });
      tail = run.catch(() => {});
      return run;
    };
  })(),
};

/** A subscription billed on the 7th: `runTo` charges the card on every due date. */
function stripeStub(nextCharge: Date, over: Record<string, unknown> = {}) {
  const sub = {
    id: "sub_a", status: "active", cancel_at: seconds(pkt(2027, 11, 7)) as number | null, cancel_at_period_end: false, trial_end: null as number | null,
    metadata: { sirahOrderId: "order-a" } as Record<string, string>, items: { data: [{ current_period_end: seconds(nextCharge) }] },
    latest_invoice: null as unknown, ...over,
  };
  const updates: Array<{ params: Record<string, unknown>; key: string }> = [];
  const charged: string[] = [];
  let down = false;
  const client = {
    accounts: { retrieve: async () => ({ id: "acct_synthetic" }) },
    subscriptions: {
      retrieve: async () => { if (down) throw new Error("connection"); return structuredClone(sub); },
      update: async (_id: string, params: { trial_end: number; metadata: Record<string, string> }, options: { idempotencyKey: string }) => {
        updates.push({ params, key: options.idempotencyKey });
        sub.trial_end = params.trial_end;
        sub.items.data[0].current_period_end = params.trial_end;
        sub.status = "trialing";
        Object.assign(sub.metadata, params.metadata);
        return structuredClone(sub);
      },
    },
  };
  return {
    client: client as never, sub, updates, charged,
    setDown: (value: boolean) => { down = value; },
    runTo(until: Date) {
      for (;;) {
        const due = new Date(sub.items.data[0].current_period_end * 1000);
        if (due > until || (sub.cancel_at && seconds(due) >= sub.cancel_at)) return;
        charged.push(chargeMonth(due));
        sub.status = "active";
        sub.items.data[0].current_period_end = seconds(addChargeMonths(due, 1));
      }
    },
  };
}

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: db } });
mock.module(file("../services/sirah-registration.service.ts"), { namedExports: { SirahError: TestError, jsonValue: (value: unknown) => JSON.parse(JSON.stringify(value)) } });
// The real merchant check runs: the service loads it on demand, where Node 22 does not apply a module mock.
process.env.SIRAH_STRIPE_ACCOUNT_ID = "acct_synthetic";
mock.module(file("../services/sirah-notifications.service.ts"), { namedExports: {
  queueSirahNotice: async (_tx: unknown, _order: string, kind: string, _key: string, note: string) => { notices.push(`${kind}: ${note}`); },
  dispatchSirahNotifications: async () => {},
} });
let guard: typeof import("../services/sirah-stripe-deferral.service");
before(async () => { guard = await import("../services/sirah-stripe-deferral.service"); });
beforeEach(() => {
  audits = []; notices.length = 0; failAuditWrite = null;
  order = { id: "order-a", method: "STRIPE", providerSubscriptionId: "sub_a", cancelledAt: null, nextBillingAt: pkt(2027, 1, 7) };
});
const pay = (month: string, source = `ledger:${month}`) => guard.requestStripeDeferral(db as never, order, { month, source, actor: "admin:test" });
const actions = () => audits.map((row) => row.action);

test("a student who pays January manually is not charged for January by their card, and is charged as usual from February", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  await pay("2027-01");
  const [result] = await guard.settleStripeDeferrals("order-a", stripe.client);
  assert.equal(result.status, "DEFERRED");
  assert.match(result.message, /will not be charged for January 2027/);
  stripe.runTo(pkt(2027, 3, 31));
  assert.deepEqual(stripe.charged, ["2027-02", "2027-03"]);
  assert.deepEqual(order.nextBillingAt, pkt(2027, 2, 7));
});

test("without the guard the same student is charged twice (the stub really bills)", () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  stripe.runTo(pkt(2027, 2, 28));
  assert.deepEqual(stripe.charged, ["2027-01", "2027-02"]);
});

test("only the charge date moves: no proration, and no money call exists to make", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  await pay("2027-01");
  await guard.settleStripeDeferrals("order-a", stripe.client);
  assert.deepEqual(stripe.updates.map((item) => item.params), [
    { trial_end: seconds(pkt(2027, 2, 7)), proration_behavior: "none", metadata: { sirahDeferredMonth: "2027-01" } },
  ]);
});

test("running it again, at the same time, or recording the month twice moves the charge once", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  await pay("2027-01");
  await Promise.all([1, 2, 3].map(() => guard.settleStripeDeferrals("order-a", stripe.client)));
  await guard.sweepStripeDeferrals(stripe.client);
  assert.equal(stripe.updates.length, 1);
  await pay("2027-01", "ledger:second");
  const [again] = await guard.settleStripeDeferrals("order-a", stripe.client);
  assert.equal(again.status, "ALREADY_AFTER");
  assert.equal(stripe.updates.length, 1);
  assert.equal(stripe.sub.trial_end, seconds(pkt(2027, 2, 7)));
  assert.equal(actions().filter((action) => action === guard.CHARGE_DEFERRED).length, 1, "one change, one audit of it");
});

test("every change is audited with who, which month, and the date before and after", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  await pay("2027-01");
  await guard.settleStripeDeferrals("order-a", stripe.client);
  assert.deepEqual(actions(), [guard.DEFERRAL_REQUESTED, guard.CHARGE_DEFERRED]);
  assert.equal(audits[0].actor, "admin:test");
  assert.deepEqual(audits[1].detail, {
    subscriptionId: "sub_a", month: "2027-01", source: "ledger:2027-01",
    from: pkt(2027, 1, 7).toISOString(), to: pkt(2027, 2, 7).toISOString(),
  });
});

test("Stripe down when the payment is recorded: the request survives and the sweep carries it out once", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  stripe.setDown(true);
  await pay("2027-01");
  const [failed] = await guard.settleStripeDeferrals("order-a", stripe.client);
  assert.equal(failed.status, "RETRY");
  assert.match(failed.message, /NOT been moved yet/);
  assert.equal(notices.length, 0, "a short outage does not alarm staff");
  await guard.sweepStripeDeferrals(stripe.client, new Date(Date.now() + 3 * 3600 * 1000));
  await guard.sweepStripeDeferrals(stripe.client, new Date(Date.now() + 4 * 3600 * 1000));
  assert.equal(notices.length, 1, "a long one does, once");
  stripe.setDown(false);
  assert.deepEqual(await guard.sweepStripeDeferrals(stripe.client), { orders: 1, DEFERRED: 1 });
  assert.deepEqual(await guard.sweepStripeDeferrals(stripe.client), { orders: 0 });
  assert.equal(stripe.updates.length, 1);
});

test("Stripe moved the date but our record of it was lost: the retry records it and does not move it again", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  await pay("2027-01");
  failAuditWrite = guard.CHARGE_DEFERRED;
  assert.equal((await guard.settleStripeDeferrals("order-a", stripe.client))[0].status, "RETRY");
  assert.equal((await guard.settleStripeDeferrals("order-a", stripe.client))[0].status, "DEFERRED");
  assert.equal(stripe.updates.length, 1);
  assert.equal(audits.at(-1)?.detail.reason, "RECOVERED");
});

test("two months paid ahead are both skipped; a later month waits until its own charge is next", async () => {
  const two = stripeStub(pkt(2027, 1, 7));
  await pay("2027-02"); await pay("2027-01");
  await guard.settleStripeDeferrals("order-a", two.client);
  two.runTo(pkt(2027, 4, 30));
  assert.deepEqual(two.charged, ["2027-03", "2027-04"]);

  audits = [];
  const later = stripeStub(pkt(2027, 1, 7));
  await pay("2027-02");
  const [waiting] = await guard.settleStripeDeferrals("order-a", later.client);
  assert.equal(waiting.status, "WAITING");
  assert.equal(later.updates.length, 0, "January is still owed, so January is still charged");
  later.runTo(pkt(2027, 1, 8));
  await guard.sweepStripeDeferrals(later.client);
  later.runTo(pkt(2027, 3, 31));
  assert.deepEqual(later.charged, ["2027-01", "2027-03"]);
});

test("a past month, or one the card already paid, moves nothing", async () => {
  const stripe = stripeStub(pkt(2027, 2, 7));
  await pay("2027-01");
  const [result] = await guard.settleStripeDeferrals("order-a", stripe.client);
  assert.equal(result.status, "ALREADY_AFTER");
  assert.match(result.message, /paid twice/);
  assert.equal(stripe.updates.length, 0);
  assert.deepEqual(actions(), [guard.DEFERRAL_REQUESTED, guard.DEFERRAL_NOT_NEEDED]);
});

test("a card Stripe is already collecting from is left alone and raised with staff, once", async () => {
  const overdue = stripeStub(pkt(2027, 2, 7), { status: "past_due" });
  await pay("2027-01");
  assert.equal((await guard.settleStripeDeferrals("order-a", overdue.client))[0].status, "BLOCKED");
  await guard.sweepStripeDeferrals(overdue.client);
  assert.equal(overdue.updates.length, 0);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /^CARD_DEFERRAL: January 2027 was paid manually/);

  // Recorded minutes after the charge date: the invoice exists but is not collected yet.
  audits = []; notices.length = 0;
  const issued = stripeStub(pkt(2027, 2, 7), { latest_invoice: { status: "draft", amount_due: 2000, created: seconds(pkt(2027, 1, 7)) } });
  await pay("2027-01");
  assert.equal((await guard.settleStripeDeferrals("order-a", issued.client))[0].status, "BLOCKED");
  assert.equal(notices.length, 1);
});

test("an ended, ending or replaced subscription is never touched, and no subscription asks for nothing", async () => {
  for (const over of [{ status: "canceled" }, { cancel_at_period_end: true }, { cancel_at: seconds(pkt(2027, 1, 7)) }]) {
    audits = [];
    const stripe = stripeStub(pkt(2027, 1, 7), over);
    await pay("2027-01");
    assert.equal((await guard.settleStripeDeferrals("order-a", stripe.client))[0].status, "NO_CHARGE");
    assert.equal(stripe.updates.length, 0);
  }
  audits = [];
  const stripe = stripeStub(pkt(2027, 1, 7));
  await pay("2027-01");
  order.providerSubscriptionId = null;
  assert.equal((await guard.settleStripeDeferrals("order-a", stripe.client))[0].status, "NO_CHARGE");
  audits = [];
  assert.equal(await pay("2027-01"), false);
  order.providerSubscriptionId = "I-PAYPAL";
  assert.equal(await pay("2027-01"), false);
  assert.equal(audits.length, 0);
  assert.equal(stripe.updates.length, 0);
});

test("a subscription that names another registration is refused", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7), { metadata: { sirahOrderId: "someone-else" } });
  await pay("2027-01");
  assert.equal((await guard.settleStripeDeferrals("order-a", stripe.client))[0].status, "RETRY");
  assert.equal(stripe.updates.length, 0);
});

test("removing a payment drops a waiting request, and says when the card was already moved", async () => {
  const stripe = stripeStub(pkt(2027, 1, 7));
  await pay("2027-01", "ledger:p1");
  assert.equal(await guard.withdrawStripeDeferral(db as never, "order-a", "ledger:p1", "admin:test"), false);
  assert.deepEqual(await guard.settleStripeDeferrals("order-a", stripe.client), []);
  assert.equal(stripe.updates.length, 0);
  await pay("2027-01", "ledger:p2");
  await guard.settleStripeDeferrals("order-a", stripe.client);
  assert.equal(await guard.withdrawStripeDeferral(db as never, "order-a", "ledger:p2", "admin:test"), true);
  assert.equal(stripe.updates.length, 1, "never brought forward by itself");
});

test("the dates: Pakistan calendar, month lengths, and never past the end of the subscription", () => {
  assert.equal(chargeMonth(new Date("2027-01-31T19:00:00Z")), "2027-02", "00:00 on 1 February in Pakistan");
  assert.deepEqual(addChargeMonths(pkt(2027, 1, 31), 1), pkt(2027, 2, 28));
  assert.deepEqual(addChargeMonths(pkt(2027, 12, 7), 1), pkt(2028, 1, 7));
  assert.equal(monthEndingAt(pkt(2027, 2, 7)), "2027-01", "paid through 7 February is January's payment");
  const last = { status: "active", nextCharge: pkt(2027, 10, 20), cancelAt: pkt(2027, 11, 7), cancelAtPeriodEnd: false };
  assert.deepEqual(planDeferral(last, "2027-10"), { kind: "DEFER", from: pkt(2027, 10, 20), to: pkt(2027, 11, 7) });
});
