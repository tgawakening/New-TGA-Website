import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { mock } from "node:test";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
const queries: Record<string, unknown>[] = [];
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: { sirahOrder: { findMany: async ({ where }: { where: Record<string, unknown> }) => { queries.push(where); return []; } } } } });
mock.module(file("../lib/sirah/readiness.ts"), { namedExports: { sirahSchemaAvailable: async () => true } });
mock.module(file("../services/sirah-admin.service.ts"), { namedExports: { cancelSirahProvider: async () => {} } });
mock.module(file("../services/sirah-notifications.service.ts"), { namedExports: { queuePendingInvitations: async () => {}, dispatchSirahNotifications: async () => ({}), queueSirahNotice: async () => {} } });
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
  assert.deepEqual(endedConditions.find((item) => "accessEndsAt" in item)?.audits, { none: { action: "MONTHLY_PLAN_ACCESS_APPROVED" } });
  assert.deepEqual(due.audits, { none: { action: "MONTHLY_PLAN_ACCESS_APPROVED" } });
});
