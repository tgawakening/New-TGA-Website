import "server-only";
import type { sheets_v4 } from "@googleapis/sheets";
import { prisma } from "@/lib/prisma";
import { SIRAH_BATCH } from "@/lib/sirah/catalog";
import { registerSheetConfig, registerSheetsClient } from "@/lib/sirah/register-sheet";
import {
  planRegisterSync,
  REGISTER_LAST_SYSTEM_COLUMN,
  REGISTER_SHEET_TAB,
  type RegisterOrder,
} from "@/lib/sirah/register-sheet-rows";
import { sirahAdminOrderWhere } from "./sirah-admin.service";
import { currentSirahBillingMonth } from "./sirah-cohort.service";
import { sirahOwedMonths, sirahPlanPaidTo } from "./sirah-paid-through.service";
import { SirahError } from "./sirah-registration.service";

/* One-way sync: Sīrah fee status → the management register sheet.
 * It writes only the system columns A..O (lib/sirah/register-sheet-rows.ts)
 * and never reads, writes or clears the managers' columns P..U. It moves no
 * money and changes nothing in the database. */

/** The students CSV export's default set (Students view, current batch,
 * TGA's own students, no excluded or archived records). */
const REGISTER_FILTERS = { batch: SIRAH_BATCH, partner: "direct" };

async function loadRegisterOrders(): Promise<RegisterOrder[]> {
  const { where } = await sirahAdminOrderWhere(new URLSearchParams(REGISTER_FILTERS));
  const orders = await prisma.sirahOrder.findMany({
    where,
    select: {
      id: true,
      createdAt: true,
      countryName: true,
      phoneE164: true,
      plan: true,
      method: true,
      currency: true,
      amountMinor: true,
      paidMinor: true,
      refundedMinor: true,
      paidCount: true,
      pricingVersion: true,
      paymentState: true,
      enrolmentState: true,
      nextBillingAt: true,
      cancelledAt: true,
      accessEndsAt: true,
      leftType: true,
      leftReason: true,
      graceAccessUntil: true,
      graceAccessReason: true,
      user: { select: { fullName: true, email: true } },
      events: { where: { kind: "REFUND_PENDING" }, select: { kind: true, amountMinor: true } },
    },
  });
  const plans = await prisma.sirahPaymentPlan.findMany({
    where: { orderId: { in: orders.map((order) => order.id) } },
    select: { orderId: true },
  });
  const now = new Date();
  const { start } = await currentSirahBillingMonth(now);
  const [owed, paidTo] = await Promise.all([sirahOwedMonths(where, start, now), sirahPlanPaidTo(where, start, now)]);
  const planned = new Set(plans.map((plan) => plan.orderId));
  return orders.map((order) => ({ ...order, hasMonthlyPlan: planned.has(order.id), owedMonth: owed.get(order.id) ?? null, planPaidTo: paidTo.get(order.id) ?? null }));
}

export type RegisterSyncResult = { updated: number; appended: number; flagged: number };

async function runRegisterSync(sheets?: sheets_v4.Sheets): Promise<RegisterSyncResult> {
  const config = registerSheetConfig();
  if (!config) throw new SirahError("The register sheet sync is not configured.", 503);
  sheets ??= registerSheetsClient(config);
  const tab = REGISTER_SHEET_TAB;
  const [orders, read] = await Promise.all([
    loadRegisterOrders(),
    sheets.spreadsheets.values.batchGet({
      spreadsheetId: config.sheetId,
      ranges: [`${tab}!C:C`, `${tab}!L1`],
      majorDimension: "COLUMNS",
    }),
  ]);
  const [emails, header] = read.data.valueRanges ?? [];
  const plan = planRegisterSync(orders, emails?.values?.[0] ?? [], new Date(), header?.values?.[0]?.[0]);
  if (plan.data.length)
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: config.sheetId,
      requestBody: { valueInputOption: "RAW", data: plan.data },
    });
  if (plan.append.length)
    await sheets.spreadsheets.values.append({
      spreadsheetId: config.sheetId,
      range: `${tab}!A:${REGISTER_LAST_SYSTEM_COLUMN}`,
      valueInputOption: "RAW",
      // Fresh rows: never fills a half-used row a manager left below the table.
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: plan.append },
    });
  return { updated: plan.updated, appended: plan.appended, flagged: plan.flagged };
}

// One sync at a time in this process, so two runs never both append the
// same new student.
let tail: Promise<unknown> = Promise.resolve();

/** Push the system columns now. Throws when not configured or on a Google error. */
export function syncRegisterSheet(sheets?: sheets_v4.Sheets): Promise<RegisterSyncResult> {
  const run = tail.then(() => runRegisterSync(sheets));
  tail = run.catch(() => {});
  return run;
}

let queued = false;
let draining = false;

/**
 * Fire-and-forget refresh after a payment change. Never throws and never
 * blocks the caller; a no-op until the sheet is configured. A burst of changes
 * collapses into one follow-up sync. Failures are logged only: the scheduled
 * daily sync catches anything missed.
 */
export function queueRegisterSheetSync() {
  try {
    if (!registerSheetConfig()) return;
    queued = true;
    if (draining) return;
    draining = true;
    void (async () => {
      try {
        while (queued) {
          queued = false;
          await syncRegisterSheet().catch((error) =>
            console.error("[sirah-register-sync] sync failed", error instanceof Error ? error.message : error),
          );
        }
      } finally {
        draining = false;
      }
    })();
  } catch (error) {
    console.error("[sirah-register-sync] could not queue", error instanceof Error ? error.message : error);
  }
}
