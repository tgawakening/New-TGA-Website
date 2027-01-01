import "server-only";
import type { SirahOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { BillingCycle } from "@/lib/sirah/billing-cycle";
import { INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import { SIRAH_BATCH } from "@/lib/sirah/catalog";
import { orderCohortDates, orderOffCycle, PLAN_REANCHORED_ACTION, reanchorPlan, withPlanDates, type OrderDates, type PlanDates } from "@/lib/sirah/plan-reanchor";
import { sirahBillingCycle } from "./sirah-billing-cycle.service";
import { currentSirahBillingMonth } from "./sirah-cohort.service";
import { sirahStanding, type SirahStanding } from "./sirah-group.service";
import { sirahOwedMonths, sirahPlanPaidTo } from "./sirah-paid-through.service";
import { canAccessSirahWithPlan, type SirahReadDb } from "./sirah-plan-access.service";
import { isManualMonthlyMethod } from "@/lib/sirah/standard-monthly";
import { suppressSirahNotice } from "./sirah-notifications.service";
import { auditSirah } from "./sirah-registration.service";
import { assertLedgerUnlocked, lockLedgerOrder } from "./sirah-settlement.service";

/* Monthly plans on the student's sign-up day, moved to the cohort billing day
 * (scripts/sirah-reanchor-plans.ts). An order opens the course by its own
 * dates whatever its plan says, so one with no cohort cycle, or a cycle that
 * runs late, is put right in the same step; so is an order with no cycle whose
 * plan is on the cohort day already. Dates only: amounts, arrears, paid counts, states and ledger
 * payments are never written. */

const ACTOR = "system:plan-reanchor";
export type PlanState = { access: boolean; standing: SirahStanding };

/** Archived and excluded (test) records are left alone. */
const COHORT_ORDERS = { batchCode: SIRAH_BATCH, ...INCLUDED_ORDERS };

async function cohortPlans(db: SirahReadDb) {
  const plans = await db.sirahPaymentPlan.findMany({
    where: { order: COHORT_ORDERS },
    include: { periods: { include: { payments: true } } },
  });
  const orders = new Map((await db.sirahOrder.findMany({
    where: { id: { in: plans.map((plan) => plan.orderId) } },
    include: { user: { select: { email: true } }, events: { where: { kind: { in: ["FIRST", "RENEWAL"] } }, select: { kind: true, createdAt: true } } },
  })).map((order) => [order.id, order]));
  return plans.map((plan) => ({ plan, order: orders.get(plan.orderId)! })).sort((a, b) => a.order.reference.localeCompare(b.order.reference));
}
type Found = Awaited<ReturnType<typeof cohortPlans>>[number];
type PlanRow = Found["plan"];

/** Plans to move, and plans in place whose order has no cohort cycle. */
const needsMove = ({ plan, order }: Found, cycle: BillingCycle) =>
  plan.billingDay !== cycle.billingDay || (!order.cancelledAt && orderOffCycle(order));

const newOrderDates = (order: Found["order"], plan: PlanRow, cycle: BillingCycle, now: Date) => {
  const received = order.events.filter((event) => ["FIRST", "RENEWAL"].includes(event.kind)).map((event) => event.createdAt.getTime());
  return orderCohortDates(order, plan, received.length ? new Date(Math.min(...received)) : null, cycle, now);
};

/** The database as it would read once one plan and its order have their new dates. */
function withNewDates(db: SirahReadDb, planId: string, change: PlanDates, orderId: string, orderChange: OrderDates | null): SirahReadDb {
  const moved = (plan: PlanRow) => (plan.id === planId ? withPlanDates(plan, change) : plan);
  const sirahOrder = {
    findMany: async (args: never) => (await db.sirahOrder.findMany(args)).map((order) => (order.id === orderId ? { ...order, ...orderChange } : order)),
  };
  const sirahPaymentPlan = {
    findUnique: async (args: never) => { const plan = await db.sirahPaymentPlan.findUnique(args) as PlanRow | null; return plan && moved(plan); },
    findMany: async (args: never) => (await db.sirahPaymentPlan.findMany(args) as unknown as PlanRow[]).map(moved),
  };
  return {
    sirahOrder: sirahOrder as unknown as SirahReadDb["sirahOrder"], sirahAudit: db.sirahAudit, sirahLedgerPayment: db.sirahLedgerPayment, sirahCohort: db.sirahCohort,
    sirahPaymentPlan: sirahPaymentPlan as unknown as SirahReadDb["sirahPaymentPlan"],
  };
}

/** The site's own answers for one student. */
async function stateOf(db: SirahReadDb, order: SirahOrder, monthStart: Date, now: Date): Promise<PlanState> {
  const owed = await sirahOwedMonths({ id: order.id }, monthStart, now, db);
  const paidTo = await sirahPlanPaidTo({ id: order.id }, monthStart, now, db);
  return {
    access: await canAccessSirahWithPlan(order, now, db),
    standing: await sirahStanding({ ...order, owedMonth: owed.get(order.id) ?? null, planPaidTo: paidTo.get(order.id) ?? null }, monthStart, now, db),
  };
}

/** Why this result is not one of the expected ones, or null. */
function unexpected(before: PlanState, after: PlanState) {
  if (["PAID", "PAY_LATER"].includes(after.standing) && after.access && before.standing === after.standing) return null;
  if (after.standing === "PENDING" && !after.access && ["DUE", "PENDING"].includes(before.standing)) return null;
  return `${before.standing} to ${after.standing} is not an expected result`;
}

/** Every plan to move, its and its order's new dates, and the student's state
 * before and after. Reads only; `after` is worked out in memory. */
export async function reviewPlanReanchor(now: Date, db: SirahReadDb = prisma) {
  const cycle = await sirahBillingCycle(db);
  const month = await currentSirahBillingMonth(now);
  const rows = [], found = await cohortPlans(db);
  for (const { plan, order } of found.filter((item) => needsMove(item, cycle))) {
    const result = reanchorPlan(plan, cycle, now);
    const before = await stateOf(db, order, month.start, now);
    const orderChange = result.ok ? newOrderDates(order, withPlanDates(plan, result.after), cycle, now) : null;
    const after = result.ok
      ? await stateOf(withNewDates(db, plan.id, result.after, order.id, orderChange), { ...order, ...orderChange }, month.start, now)
      : null;
    rows.push({
      plan, order, before, after, change: result.ok ? result.after : null, orderChange,
      problem: result.ok ? unexpected(before, after!) : result.reason,
    });
  }
  const inPlace = found.filter((item) => !needsMove(item, cycle));
  return {
    cycle, month, rows,
    /** Reported only: plan and cycle are in place, but the order's own dates run later than the months paid. */
    inPlaceButLate: inPlace.filter(({ plan, order }) => !order.cancelledAt && newOrderDates(order, plan, cycle, now)).map(({ order }) => order.user.email),
    /** Reported only: moved by hand earlier, so the plan is on the cohort day but its saved dates are not. */
    onCohortDayWithOldDates: inPlace.filter(({ plan }) => [plan.firstDueAt, ...plan.periods.map((period) => period.dueAt)].some((date) => date.getUTCDate() !== cycle.billingDay)).length,
  };
}
export type PlanReanchorReview = Awaited<ReturnType<typeof reviewPlanReanchor>>;

export class PlanReanchorStopped extends Error {}

/** Writes every plan or none. The review is repeated on locked rows, and the
 * result is read back through the same access rules before it is committed. */
export function applyPlanReanchor(now: Date) {
  return prisma.$transaction(async (tx) => {
    const cycle = await sirahBillingCycle(tx);
    for (const { order } of (await cohortPlans(tx)).filter((item) => needsMove(item, cycle))) {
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
    for (const { plan, order, change, orderChange, before, after } of rows) {
      const { periods, ...terms } = change!;
      const moved = await tx.sirahPaymentPlan.updateMany({ where: { id: plan.id, billingDay: plan.billingDay, firstDueAt: plan.firstDueAt }, data: terms });
      if (moved.count !== 1) throw new PlanReanchorStopped(`${order.reference} changed during the run. Nothing was written; run the report again.`);
      for (const period of periods) await tx.sirahPaymentPeriod.updateMany({ where: { id: period.id, planId: plan.id }, data: { dueAt: period.dueAt } });
      if (orderChange) {
        const joined = await tx.sirahOrder.updateMany({ where: { id: order.id, revision: order.revision, cycleFirstDueAt: order.cycleFirstDueAt }, data: { ...orderChange, revision: { increment: 1 } } });
        if (joined.count !== 1) throw new PlanReanchorStopped(`${order.reference} changed during the run. Nothing was written; run the report again.`);
        // The new due date has passed, so the next sweep would email a "payment due" for it.
        if (orderChange.nextBillingAt && orderChange.nextBillingAt <= now && isManualMonthlyMethod(order.method))
          await suppressSirahNotice(tx, order.id, "RENEWAL_DUE", orderChange.nextBillingAt.toISOString(), "Due date corrected by the payment plan move: staff tell the student.");
      }
      await auditSirah(tx, order.id, ACTOR, PLAN_REANCHORED_ACTION, {
        before: { billingDay: plan.billingDay, firstDueAt: plan.firstDueAt, changeAt: plan.changeAt, periods: plan.periods.map(({ id, periodMonth, dueAt }) => ({ id, periodMonth, dueAt })) },
        after: change, state: { before, after },
        ...(orderChange ? { order: { before: Object.fromEntries(Object.keys(orderChange).map((key) => [key, order[key as keyof OrderDates]])), after: orderChange } } : {}),
      });
    }
    for (const { order, after } of rows) {
      const read = await stateOf(tx, await tx.sirahOrder.findUniqueOrThrow({ where: { id: order.id } }), month.start, now);
      if (read.standing !== after!.standing || read.access !== after!.access)
        throw new PlanReanchorStopped(`${order.reference} read back as ${read.standing}, not ${after!.standing}. Nothing was written.`);
    }
    if ((await ledger()) !== payments) throw new PlanReanchorStopped("Ledger payments changed during the run. Nothing was written.");
    return rows.length;
  }, { isolationLevel: "Serializable", maxWait: 10_000, timeout: 60_000 });
}
