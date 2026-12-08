/* December-due migration with --no-notify: an order it moves is never sent
 * the payment-due (RENEWAL_DUE) email by the maintenance sweep, while every
 * other order's notice is queued as before.
 *
 * Runs the real migration write (services/sirah-december-due.service.ts), the
 * real maintenance sweep and the real notice queue (queueSirahNotice) against
 * an in-memory stand-in for the three tables they touch; only the sweep's
 * unrelated passes (providers, classroom, LMS, archive) are stubbed.
 *   npm run test:sirah-december-due-notify */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { mock } from "node:test";
import { planDecemberDue, type DecemberDueOrder } from "../lib/sirah/december-due-fix";
import { NO_STAFF_SIGNALS } from "../lib/sirah/standard-monthly";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
const pk = (local: string) => new Date(Date.parse(`${local.length === 10 ? `${local}T00:00:00` : local}+05:00`));

type Row = Record<string, unknown>;
const orders = new Map<string, Row>();
const notifications = new Map<string, Row>();
const audits: Row[] = [];

/** Prisma-style where: plain equality, { lte }, { lt }, { in }. */
function matches(row: Row, where: Row) {
  return Object.entries(where).every(([k, cond]) => {
    if (k === "NOT" || k === "OR" || k === "course") return true;
    const v = row[k];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { lte?: Date; lt?: number | Date; in?: unknown[] };
      if (c.lte !== undefined) return v instanceof Date && v <= c.lte;
      if (c.lt !== undefined) return (v as number | Date) < c.lt;
      if (c.in) return c.in.includes(v);
      return true;
    }
    return v instanceof Date && cond instanceof Date ? v.getTime() === cond.getTime() : v === cond;
  });
}

const db = {
  sirahOrder: {
    // The sweep's renewal pass is the only query that filters on nextBillingAt;
    // its other passes find nothing here.
    findMany: async ({ where }: { where: Row }) =>
      "nextBillingAt" in where ? [...orders.values()].filter((o) => matches(o, where)).map((o) => ({ ...o, paymentPlan: null })) : [],
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
      const o = orders.get(where.id);
      if (!o) throw Error(`no order ${where.id}`);
      return { ...o };
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const o = orders.get(where.id as string);
      if (!o || !matches(o, where)) return { count: 0 };
      for (const [k, v] of Object.entries(data))
        o[k] = v && typeof v === "object" && "increment" in (v as Row) ? (o[k] as number) + ((v as { increment: number }).increment) : v;
      return { count: 1 };
    },
  },
  sirahNotification: {
    findUnique: async ({ where }: { where: { key: string } }) => notifications.get(where.key) ?? null,
    create: async ({ data }: { data: Row }) => {
      if (notifications.has(data.key as string)) throw Error("unique key");
      notifications.set(data.key as string, { ...data });
      return data;
    },
    upsert: async ({ where, create }: { where: { key: string }; create: Row }) => {
      if (!notifications.has(where.key)) notifications.set(where.key, { ...create });
      return notifications.get(where.key);
    },
  },
  sirahAudit: { findFirst: async () => null },
  $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
};

mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: db } });
mock.module(file("../services/sirah-registration.service.ts"), {
  namedExports: { auditSirah: async (_tx: unknown, orderId: string, actor: string, action: string, detail: unknown) => { audits.push({ orderId, actor, action, detail }); } },
});
mock.module(file("../services/sirah-payment-plan.service.ts"), { namedExports: { planSnapshot: async () => ({ periods: [] }) } });
mock.module(file("../lib/sirah/readiness.ts"), { namedExports: { sirahSchemaAvailable: async () => true } });
mock.module(file("../services/sirah-admin.service.ts"), { namedExports: { cancelSirahProvider: async () => {} } });
mock.module(file("../services/sirah-confirmation.service.ts"), { namedExports: { addMonthsClamped: (d: Date) => d, serializable: async () => {} } });
mock.module(file("../services/sirah-online.service.ts"), { namedExports: { verifySirahStripeSession: async () => {}, verifySirahPaypal: async () => {}, resetUnsettledSirahCheckout: async () => {}, paypalRequest: async () => {} } });
mock.module(file("../services/sirah-classroom-email.service.ts"), { namedExports: { runClassroomEmails: async () => ({}) } });
mock.module(file("../lib/lms/notifications.ts"), { namedExports: { runLmsNotifications: async () => ({}) } });
mock.module(file("../services/sirah-records.service.ts"), { namedExports: { purgeExpiredArchivedSirahOrders: async () => ({}) } });

// The real notice queue and suppression; only the email sending pass is held
// back, so the test can see exactly what would be sent. Loaded once, after the
// mocks above are in place.
let loaded: Promise<{
  notices: typeof import("../services/sirah-notifications.service");
  applyDecemberDueFix: typeof import("../services/sirah-december-due.service").applyDecemberDueFix;
  maintainSirahOrders: typeof import("../services/sirah-maintenance.service").maintainSirahOrders;
}> | null = null;
function load() {
  loaded ??= (async () => {
    const notices = await import("../services/sirah-notifications.service");
    mock.module(file("../services/sirah-notifications.service.ts"), {
      namedExports: { ...notices, queuePendingInvitations: async () => {}, dispatchSirahNotifications: async () => ({ sent: 0 }) },
    });
    const { applyDecemberDueFix } = await import("../services/sirah-december-due.service");
    const { maintainSirahOrders } = await import("../services/sirah-maintenance.service");
    return { notices, applyDecemberDueFix, maintainSirahOrders };
  })();
  return loaded;
}

/** States the dispatcher picks up and sends (dispatchSirahNotifications). */
const SENDABLE = ["PENDING", "FAILED", "SKIPPED", "SENDING", "HELD_ACCESS", "GROUP_CONFIGURATION_CHANGED"];
const noticesOf = (orderId: string) => [...notifications.values()].filter((n) => n.orderId === orderId && n.kind === "RENEWAL_DUE");
const sendable = (orderId: string) => noticesOf(orderId).filter((n) => SENDABLE.includes(n.state as string));

/** A November joiner on 7 Jan 2027 (old rule), as the migration finds it. */
function novemberJoiner(id: string): DecemberDueOrder & Row {
  return {
    id, reference: `SIRAH-${id}`, revision: 3, userId: `u-${id}`,
    user: { email: `${id}@example.test`, fullName: `Student ${id}`, status: "ACTIVE" }, receipts: [],
    phoneE164: "+923000000000", countryCode: "PK", countryName: "Pakistan", batchCode: "2026", currency: "PKR", terms: null,
    plan: "MONTHLY", method: "JAZZCASH", providerSubscriptionId: null,
    createdAt: pk("2026-11-24T10:00:00"), programmeStart: pk("2026-11-24T10:00:00"),
    cycleBillingDay: 7, cycleGraceDay: 15, cycleFirstDueAt: pk("2027-01-07"),
    programmeEnd: pk("2027-12-07"), nextBillingAt: pk("2027-01-07"), accessEndsAt: pk("2027-01-16"),
    paidCount: 1, paidMinor: 350000, refundedMinor: 0, amountMinor: 350000,
    paymentState: "PAID", enrolmentState: "ACTIVE", cancelledAt: null, archivedAt: null, excludedAt: null,
    hasLedgerPlan: false, ledgerTotalMinor: 0, signals: NO_STAFF_SIGNALS,
  };
}

async function migrate(id: string, notify: boolean) {
  const o = novemberJoiner(id);
  orders.set(id, o);
  const plan = planDecemberDue(o);
  assert.equal(plan.outcome, "FIX");
  if (plan.outcome !== "FIX") throw Error("unreachable");
  const { applyDecemberDueFix } = await load();
  await db.$transaction((tx) => applyDecemberDueFix(tx as never, o as never, plan, { notify }));
  return plan;
}

test("--no-notify: the moved order is never sent the payment-due email; other orders are", async () => {
  const { maintainSirahOrders } = await load();
  const quietPlan = await migrate("quiet", false);
  await migrate("loud", true);
  // A student the migration never touched, also due on 7 December.
  orders.set("other", { ...novemberJoiner("other"), cycleFirstDueAt: pk("2026-12-07"), nextBillingAt: pk("2026-12-07"), accessEndsAt: pk("2026-12-16"), programmeEnd: pk("2027-11-07") });

  // The migration writes the same order data with or without --no-notify.
  const pick = (id: string) => { const o = orders.get(id)!; return [o.cycleFirstDueAt, o.programmeEnd, o.nextBillingAt, o.accessEndsAt, o.paidCount, o.paidMinor].map(String); };
  assert.deepEqual(pick("quiet"), pick("loud"));
  assert.equal((orders.get("quiet")!.nextBillingAt as Date).getTime(), pk("2026-12-07").getTime());
  assert.equal(orders.get("quiet")!.paidCount, 1);
  assert.equal(orders.get("quiet")!.paidMinor, 350000);

  // Before the sweep: the quiet order's 7 December notice is already recorded as suppressed.
  assert.deepEqual(noticesOf("quiet").map((n) => n.state), ["SUPPRESSED"]);
  assert.equal(noticesOf("loud").length, 0);

  await maintainSirahOrders();

  assert.equal(sendable("quiet").length, 0, "no payment-due email for the order moved with --no-notify");
  assert.deepEqual(noticesOf("quiet").map((n) => n.state), ["SUPPRESSED"]);
  assert.equal(sendable("loud").length, 1, "moved without --no-notify: emailed as before");
  assert.equal(sendable("other").length, 1, "an unrelated student is emailed as before");

  // The sweep still does everything else: December is owed, access through 15 December.
  assert.equal(orders.get("quiet")!.paymentState, "UNPAID");
  assert.equal((orders.get("quiet")!.accessEndsAt as Date).getTime(), pk("2026-12-16").getTime());

  // A second sweep does not send it either.
  await maintainSirahOrders();
  assert.equal(sendable("quiet").length, 0);

  // The audit records the choice, with the dates --restore puts back.
  const fix = audits.find((a) => a.orderId === "quiet" && a.action === "FIRST_DUE_NEXT_MONTH_FIXED")!.detail as Row;
  assert.equal(fix.notify, false);
  assert.equal(fix.noticesSuppressed, 1);
  assert.equal((fix.before as Row).cycleFirstDueAt, quietPlan.before.cycleFirstDueAt!.toISOString());
  assert.equal((audits.find((a) => a.orderId === "loud")!.detail as Row).noticesSuppressed, 0);
});

test("--no-notify suppresses only the 7 December notice: a later month's reminder is queued as usual", async () => {
  const { notices } = await load();
  await notices.queueSirahNotice(db as never, "quiet", "RENEWAL_DUE", pk("2027-01-07").toISOString());
  assert.equal(sendable("quiet").length, 1);
  assert.equal(noticesOf("quiet").filter((n) => n.state === "SUPPRESSED").length, 1);
});
