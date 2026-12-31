import "server-only";
import type { SirahOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { orderCycle, type BillingCycle } from "@/lib/sirah/billing-cycle";
import { SIRAH_BATCH } from "@/lib/sirah/catalog";
import { PLAN_REANCHORED_ACTION, reanchorPlan, withPlanDates, type PlanDates } from "@/lib/sirah/plan-reanchor";
import { sirahBillingCycle } from "./sirah-billing-cycle.service";
import { currentSirahBillingMonth } from "./sirah-cohort.service";
import { sirahStanding, type SirahStanding } from "./sirah-group.service";
import { sirahOwedMonths } from "./sirah-paid-through.service";
import { canAccessSirahWithPlan, type SirahReadDb } from "./sirah-plan-access.service";
import { auditSirah } from "./sirah-registration.service";
import { assertLedgerUnlocked, lockLedgerOrder } from "./sirah-settlement.service";

/* Monthly plans on the student's sign-up day, moved to the cohort billing day
 * (scripts/sirah-reanchor-plans.ts). Dates only: amounts, arrears, periods,
 * ledger payments and the order itself are never written. */

const ACTOR = "system:plan-reanchor";
export type PlanState = { access: boolean; standing: SirahStanding };

async function findPlans(db: SirahReadDb, cycle: BillingCycle) {
  const plans = await db.sirahPaymentPlan.findMany({
    where: { billingDay: { not: cycle.billingDay }, order: { batchCode: SIRAH_BATCH } },
    include: { periods: { include: { payments: true } } },
  });
  const orders = new Map((await db.sirahOrder.findMany({
    where: { id: { in: plans.map((plan) => plan.orderId) } },
    include: { user: { select: { email: true } } },
  })).map((order) => [order.id, order]));
  return plans.map((plan) => ({ plan, order: orders.get(plan.orderId)! })).sort((a, b) => a.order.reference.localeCompare(b.order.reference));
}
type PlanRow = Awaited<ReturnType<typeof findPlans>>[number]["plan"];

/** The database as it would read once the plans have their new dates. */
function withNewDates(db: SirahReadDb, changes: Map<string, PlanDates>): SirahReadDb {
  const moved = (plan: PlanRow) => { const after = changes.get(plan.id); return after ? withPlanDates(plan, after) : plan; };
  const sirahPaymentPlan = {
    findUnique: async (args: never) => { const plan = await db.sirahPaymentPlan.findUnique(args) as PlanRow | null; return plan && moved(plan); },
    findMany: async (args: never) => (await db.sirahPaymentPlan.findMany(args) as unknown as PlanRow[]).map(moved),
  };
  return {
    sirahOrder: db.sirahOrder, sirahAudit: db.sirahAudit, sirahLedgerPayment: db.sirahLedgerPayment, sirahCohort: db.sirahCohort,
    sirahPaymentPlan: sirahPaymentPlan as unknown as SirahReadDb["sirahPaymentPlan"],
  };
}

/** The site's own answers for one student. */
async function stateOf(db: SirahReadDb, order: SirahOrder, monthStart: Date, now: Date): Promise<PlanState> {
  const owed = await sirahOwedMonths({ id: order.id }, monthStart, now, db);
  return {
    access: await canAccessSirahWithPlan(order, now, db),
    standing: await sirahStanding({ ...order, owedMonth: owed.get(order.id) ?? null }, monthStart, now, db),
  };
}

/** Why this result is not one of the two expected ones, or null. */
function unexpected(before: PlanState, after: PlanState) {
  if (after.standing === "PAID" && after.access && before.standing === "PAID") return null;
  if (after.standing === "PENDING" && !after.access && ["DUE", "PENDING"].includes(before.standing)) return null;
  return `${before.standing} to ${after.standing} is not an expected result`;
}

/** Every plan off the cohort day, its new dates, and the student's state
 * before and after. Reads only; `after` is worked out in memory. */
export async function reviewPlanReanchor(now: Date, db: SirahReadDb = prisma) {
  const cycle = await sirahBillingCycle(db);
  const month = await currentSirahBillingMonth(now);
  const rows = [];
  for (const { plan, order } of await findPlans(db, cycle)) {
    const result = reanchorPlan(plan, cycle, now);
    const before = await stateOf(db, order, month.start, now);
    const after = result.ok ? await stateOf(withNewDates(db, new Map([[plan.id, result.after]])), order, month.start, now) : null;
    rows.push({
      plan, order, before, after, change: result.ok ? result.after : null,
      problem: result.ok ? unexpected(before, after!) : result.reason,
      /** The order's own dates also give access, on the sign-up day, whatever the plan says. */
      signUpSchedule: !orderCycle(order),
    });
  }
  // Moved by hand earlier: the plan is on the cohort day but its saved dates are not.
  const leftBehind = await db.sirahPaymentPlan.findMany({ where: { billingDay: cycle.billingDay, order: { batchCode: SIRAH_BATCH } }, include: { periods: true } });
  return {
    cycle, month, rows,
    onCohortDayWithOldDates: leftBehind.filter((plan) => [plan.firstDueAt, ...plan.periods.map((period) => period.dueAt)].some((date) => date.getUTCDate() !== cycle.billingDay)).length,
  };
}
export type PlanReanchorReview = Awaited<ReturnType<typeof reviewPlanReanchor>>;

export class PlanReanchorStopped extends Error {}

/** Writes every plan or none. The review is repeated on locked rows, and the
 * result is read back through the same access rules before it is committed. */
export function applyPlanReanchor(now: Date) {
  return prisma.$transaction(async (tx) => {
    const cycle = await sirahBillingCycle(tx);
    for (const { order } of await findPlans(tx, cycle)) {
      await lockLedgerOrder(tx, order.id);
      await assertLedgerUnlocked(tx, order.id);
    }
    const { rows, month } = await reviewPlanReanchor(now, tx);
    const stop = rows.filter((row) => row.problem);
    if (stop.length) throw new PlanReanchorStopped(`Nothing was written. ${stop.map((row) => `${row.order.reference}: ${row.problem}`).join("; ")}`);
    const ids = rows.map((row) => row.order.id);
    const ledger = async () => JSON.stringify((await tx.sirahLedgerPayment.findMany({ where: { orderId: { in: ids } }, orderBy: { id: "asc" } }))
      .map((payment) => [payment.id, payment.periodId, payment.amountMinor, payment.receivedAt]));
    const payments = await ledger();
    for (const { plan, order, change, before, after } of rows) {
      const { periods, ...terms } = change!;
      const moved = await tx.sirahPaymentPlan.updateMany({ where: { id: plan.id, billingDay: plan.billingDay, firstDueAt: plan.firstDueAt }, data: terms });
      if (moved.count !== 1) throw new PlanReanchorStopped(`${order.reference} changed during the run. Nothing was written; run the report again.`);
      for (const period of periods) await tx.sirahPaymentPeriod.updateMany({ where: { id: period.id, planId: plan.id }, data: { dueAt: period.dueAt } });
      await auditSirah(tx, order.id, ACTOR, PLAN_REANCHORED_ACTION, {
        before: { billingDay: plan.billingDay, firstDueAt: plan.firstDueAt, changeAt: plan.changeAt, periods: plan.periods.map(({ id, periodMonth, dueAt }) => ({ id, periodMonth, dueAt })) },
        after: change, state: { before, after },
      });
    }
    for (const { order, after } of rows) {
      const read = await stateOf(tx, order, month.start, now);
      if (read.standing !== after!.standing || read.access !== after!.access)
        throw new PlanReanchorStopped(`${order.reference} read back as ${read.standing}, not ${after!.standing}. Nothing was written.`);
    }
    if ((await ledger()) !== payments) throw new PlanReanchorStopped("Ledger payments changed during the run. Nothing was written.");
    return rows.length;
  }, { isolationLevel: "Serializable", maxWait: 10_000, timeout: 60_000 });
}
