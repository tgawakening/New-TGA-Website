import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { mock } from "node:test";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
const queries: Record<string, unknown>[] = [];
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: { sirahOrder: { findMany: async ({ where }: { where: Record<string, unknown> }) => { queries.push(where); return "nextBillingAt" in where ? dueOrders : Array.isArray(where.OR) && "enrolmentState" in where ? endedOrders : []; } },
  $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({ sirahOrder: { updateMany: async ({ where }: { where: { id: string } }) => { paused.push(where.id); return { count: 1 }; } } }) } } });
const dueOrders: Record<string, unknown>[] = [], endedOrders: Record<string, unknown>[] = [], closed: unknown[] = [];
const paused: string[] = [], notices: string[] = [];
const paidMonths: Record<string, boolean> = { paid: true, unpaid: false };
mock.module(file("../services/sirah-payment-plan.service.ts"), { namedExports: { planSnapshot: async (_db: unknown, id: string) => ({ periods: [{ periodMonth: "2026-12", status: paidMonths[id] ? "PAID" : "OVERDUE" }] }) } });
mock.module(file("../lib/sirah/readiness.ts"), { namedExports: { sirahSchemaAvailable: async () => true } });
mock.module(file("../services/sirah-admin.service.ts"), { namedExports: { cancelSirahProvider: async (order: { id: string }) => { closed.push(order.id); } } });
mock.module(file("../services/sirah-notifications.service.ts"), { namedExports: { queuePendingInvitations: async () => {}, dispatchSirahNotifications: async () => ({}), queueSirahNotice: async (_tx: unknown, id: string) => { notices.push(id); } } });
mock.module(file("../services/sirah-confirmation.service.ts"), { namedExports: { addMonthsClamped: (d: Date) => d, serializable: async () => {} } });
mock.module(file("../services/sirah-online.service.ts"), { namedExports: { verifySirahStripeSession: async () => {}, verifySirahPaypal: async () => {}, resetUnsettledSirahCheckout: async () => {}, paypalRequest: async () => {} } });
mock.module(file("../services/sirah-classroom-email.service.ts"), { namedExports: { runClassroomEmails: async () => ({}) } });
mock.module(file("../lib/lms/notifications.ts"), { namedExports: { runLmsNotifications: async () => ({}) } });
mock.module(file("../services/sirah-records.service.ts"), { namedExports: { purgeExpiredArchivedSirahOrders: async () => ({}) } });

test("legacy maintenance excludes plan-approved orders from its end and renewal sweeps", async () => {
  const { maintainSirahOrders } = await import("../services/sirah-maintenance.service");
  await maintainSirahOrders();
  const processing = queries.find((where) => where.paymentState === "PROCESSING");
  const ended = queries.find((where) => Array.isArray(where.OR) && where.OR.some((clause: Record<string, unknown>) => "programmeEnd" in clause));
  const due = queries.find((where) => "nextBillingAt" in where);
  assert.ok(processing && ended && due);
  assert.equal(processing.audits, undefined);
  const endedConditions = ended.OR as Record<string, unknown>[];
  assert.equal(endedConditions.find((item) => "programmeEnd" in item)?.audits, undefined);
  // Approved from a plan they are still on, or added as paid / approved from a
  // receipt with a plan: their ledger plan decides. Once moved off the plan
  // (migration) they follow the cohort cycle, approval audit or not.
  const onPlanApproval = { audits: { some: { action: "MONTHLY_PLAN_ACCESS_APPROVED" } }, paymentPlan: { isNot: null } };
  assert.deepEqual(endedConditions.find((item) => "accessEndsAt" in item)?.NOT, [onPlanApproval, {
    paymentPlan: { isNot: null }, plan: "MONTHLY", OR: [{ method: { in: ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"] } }, { providerSubscriptionId: null }], paidCount: { gt: 0 },
    cancelledAt: null, paymentState: { notIn: ["REFUNDED", "REFUND_PENDING"] },
  }]);
  assert.equal(endedConditions.find((item) => "programmeEnd" in item)?.NOT, undefined);
  assert.equal(endedConditions.find((item) => "accessEndsAt" in item)?.audits, undefined);
  assert.deepEqual(due.NOT, onPlanApproval);
  assert.equal(due.audits, undefined);
  // EasyPaisa is a manual monthly method for the renewal sweep.
  assert.deepEqual(due.method, { in: ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"] });
});

test("the renewal sweep reminds but never pauses a paid student on a ledger plan", async () => {
  const base = { plan: "MONTHLY", method: "JAZZCASH", paidCount: 1, cancelledAt: null, paymentState: "PAID", enrolmentState: "ACTIVE", nextBillingAt: new Date("2026-12-06T19:00:00Z"), programmeStart: new Date("2026-11-07T00:00:00Z"), revision: 1 };
  dueOrders.push({ ...base, id: "paid", paymentPlan: { id: "p1" } }, { ...base, id: "unpaid", paymentPlan: { id: "p2" } }, { ...base, id: "no-plan", paymentPlan: null });
  const { maintainSirahOrders } = await import("../services/sirah-maintenance.service");
  await maintainSirahOrders();
  assert.deepEqual(notices, ["unpaid", "no-plan"]);
  assert.deepEqual(paused, ["no-plan"]);
});

test("a full scholarship keeps its place: old billing dates bring no reminder and no pause", async () => {
  const { SCHOLARSHIP_ORDER_VERSION } = await import("../lib/sirah/scholarship-application");
  const past = new Date("2026-01-06T19:00:00Z"), later = new Date("2999-01-01T00:00:00Z");
  const free = { plan: "MONTHLY", method: "JAZZCASH", paidCount: 1, cancelledAt: null, paymentState: "PAID", enrolmentState: "ACTIVE", nextBillingAt: past, accessEndsAt: past, programmeEnd: later, revision: 1, paymentPlan: null, pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 };
  dueOrders.length = endedOrders.length = notices.length = paused.length = closed.length = 0;
  dueOrders.push({ ...free, id: "free" }, { ...free, id: "partial", amountMinor: 100000 });
  // Not a manual monthly payer, so the sweep would close the order for good.
  endedOrders.push({ ...free, id: "free", plan: "ANNUAL" }, { ...free, id: "partial", plan: "ANNUAL", amountMinor: 100000 }, { ...free, id: "finished", plan: "ANNUAL", programmeEnd: past });
  const { maintainSirahOrders } = await import("../services/sirah-maintenance.service");
  await maintainSirahOrders();
  assert.deepEqual(notices, ["partial"]);
  assert.deepEqual(paused, ["partial"]);
  assert.deepEqual(closed, ["partial", "finished"], "only the programme's own end closes a free place");
});
