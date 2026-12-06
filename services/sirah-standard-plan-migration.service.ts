import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { standardMonthlyPlanIssue } from "@/lib/sirah/standard-monthly";
import {
  ledgerCatchUpEventId,
  migrationRevenue,
  planStandardPlanMigration,
  STANDARD_PLAN_RESTORED_ACTION,
  STANDARD_PLAN_RETIRED_ACTION,
} from "@/lib/sirah/standard-plan-migration";
import { readBespokeSignals } from "./sirah-bespoke-signals.service";
import { sirahBillingCycle } from "./sirah-billing-cycle.service";
import { confirmSirahPaymentInTransaction, serializable } from "./sirah-confirmation.service";
import { planSnapshot } from "./sirah-payment-plan.service";
import { standardMonthlyTerms } from "./sirah-cohort.service";
import { auditSirah, jsonValue, SirahError } from "./sirah-registration.service";
import { lockLedgerOrder } from "./sirah-settlement.service";

/* Moves standard admin-added monthly students off their ledger plan, so they
 * pay in the LMS like a self-registered student (lib/sirah/standard-monthly.ts
 * says who is standard; lib/sirah/standard-plan-migration.ts works out the
 * cycle). Dry run by default. Each order is its own serializable transaction
 * with the order row locked; the plan, its periods and the ledger links are
 * kept in a STANDARD_PLAN_RETIRED audit so restoreStandardPlan can undo it. */

export const MIGRATION_ACTOR = "system:standard-monthly-migration";

type Fields = {
  paidCount: number;
  paidMinor: number;
  cycleBillingDay: number | null;
  cycleGraceDay: number | null;
  cycleFirstDueAt: Date | null;
  programmeEnd: Date | null;
  nextBillingAt: Date | null;
  accessEndsAt: Date | null;
};
type IsoFields = { [K in keyof Fields]: Fields[K] extends Date | null ? string | null : Fields[K] };

export type StandardPlanMigrationRow = {
  orderId: string;
  reference: string;
  classification: "standard" | "bespoke" | "needs-review" | "skipped";
  reason: string | null;
  applied: boolean;
  before: IsoFields;
  after: IsoFields | null;
  catchUpPayments: number;
  revenue: ReturnType<typeof migrationRevenue> | null;
};

type RetiredSnapshot = {
  plan: {
    id: string;
    billingDay: number;
    firstDueAt: string;
    monthlyMinor: number;
    arrearsPartMinor: number;
    changeAt: string | null;
    nextMonthlyMinor: number | null;
    nextArrearsMinor: number | null;
    openingArrearsMinor: number;
    createdAt: string;
  };
  periods: { id: string; periodMonth: string; dueAt: string; amountMinor: number; arrearsPartMinor: number }[];
  links: { paymentId: string; periodId: string | null }[];
  before: IsoFields;
  after: IsoFields;
  eventIdsBefore: string[];
  catchUpEventIds: string[];
  /** The order had no payment terms; the monthly terms were locked on it. */
  termsLocked: boolean;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const date = (s: string | null) => (s ? new Date(s) : null);
function fields(order: Fields): IsoFields {
  return {
    paidCount: order.paidCount,
    paidMinor: order.paidMinor,
    cycleBillingDay: order.cycleBillingDay,
    cycleGraceDay: order.cycleGraceDay,
    cycleFirstDueAt: iso(order.cycleFirstDueAt),
    programmeEnd: iso(order.programmeEnd),
    nextBillingAt: iso(order.nextBillingAt),
    accessEndsAt: iso(order.accessEndsAt),
  };
}

/** Field by field: a snapshot read back from a JSON column may order its keys differently. */
function sameFields(a: IsoFields, b: IsoFields) {
  return (Object.keys(a) as (keyof IsoFields)[]).every((key) => a[key] === b[key]) && Object.keys(a).length === Object.keys(b).length;
}

/** One order: classify it and, with `apply`, move it off its plan. */
async function migrateOne(tx: Prisma.TransactionClient, orderId: string, apply: boolean): Promise<StandardPlanMigrationRow> {
  await lockLedgerOrder(tx, orderId);
  const order = await tx.sirahOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: { paymentPlan: { include: { periods: true } }, ledgerPayments: true, events: true },
  });
  const before = fields(order);
  const row = (classification: StandardPlanMigrationRow["classification"], reason: string | null): StandardPlanMigrationRow => ({
    orderId,
    reference: order.reference,
    classification,
    reason,
    applied: false,
    before,
    after: null,
    catchUpPayments: 0,
    revenue: null,
  });
  const plan = order.paymentPlan;
  if (!plan) return row("skipped", "no ledger plan (already migrated)");
  const signals = await readBespokeSignals(tx, order);
  const issue = standardMonthlyPlanIssue({ order, plan, periods: plan.periods, signals });
  if (issue) return row(issue.kind === "bespoke" ? "bespoke" : "needs-review", issue.reason);

  const snapshot = await planSnapshot(tx, orderId);
  if (!snapshot) return row("needs-review", "plan could not be read");
  const planned = planStandardPlanMigration({
    order,
    periods: snapshot.periods,
    firstMonth: plan.firstDueAt.toISOString().slice(0, 7),
    ledger: order.ledgerPayments,
    cohort: await sirahBillingCycle(tx),
  });
  if (!planned.ok) return row("needs-review", planned.reason);
  // In-app payment needs locked payment terms (publicSirahOrder,
  // submitSirahEvidence). Admin-added orders have none: lock the current
  // monthly terms, as registration does. Not configured: staff review.
  const terms = order.terms ?? (await standardMonthlyTerms(tx, order.countryCode));
  if (!terms) return row("needs-review", "monthly payment terms are not configured, or the cohort cannot take payment yet");
  const method = order.method as "BANK_TRANSFER" | "JAZZCASH";
  const catchUpEvents = planned.catchUp.map((payment) => ({
    id: ledgerCatchUpEventId(payment.id),
    provider: method,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    createdAt: payment.receivedAt,
    kind: "RENEWAL",
  }));
  const revenue = migrationRevenue(order.events, order.ledgerPayments, catchUpEvents);
  if (!revenue.paired) return row("needs-review", "a recorded month would not pair with its ledger row in course revenue");
  const after: IsoFields = {
    ...before,
    paidCount: planned.after.paidCount,
    paidMinor: order.paidMinor + planned.catchUp.reduce((sum, payment) => sum + payment.amountMinor, 0),
    cycleBillingDay: planned.anchored.cycleBillingDay,
    cycleGraceDay: planned.anchored.cycleGraceDay,
    cycleFirstDueAt: iso(planned.after.cycleFirstDueAt),
    programmeEnd: iso(planned.after.programmeEnd),
    nextBillingAt: iso(planned.after.nextBillingAt),
    accessEndsAt: iso(planned.after.accessEndsAt),
  };
  const result: StandardPlanMigrationRow = { ...row("standard", null), after, catchUpPayments: planned.catchUp.length, revenue };
  if (!apply) return result;

  // 1. Anchor the cycle on the first payment, as if confirmed on that day.
  const anchored = await tx.sirahOrder.updateMany({
    where: { id: orderId, revision: order.revision, paidCount: 1, paymentState: "PAID", enrolmentState: "ACTIVE" },
    data: { ...planned.anchored, ...(order.terms ? {} : { terms: jsonValue(terms) }), revision: { increment: 1 } },
  });
  if (anchored.count !== 1) throw new SirahError(`${order.reference} changed during the migration.`, 409);
  // 2. Count each month already recorded in the ledger, oldest first, through
  // the normal confirmation (one event each, idempotent by its id).
  for (const payment of planned.catchUp)
    await confirmSirahPaymentInTransaction(tx, {
      orderId,
      eventId: ledgerCatchUpEventId(payment.id),
      provider: method,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      actor: MIGRATION_ACTOR,
      note: `Month already recorded in the ledger (${payment.id}); counted when moving off the ledger plan.`,
      receivedAt: payment.receivedAt,
      suppressNotices: true,
    });
  const now = fields(await tx.sirahOrder.findUniqueOrThrow({ where: { id: orderId } }));
  if (!sameFields(now, after))
    throw new SirahError(`${order.reference}: the migrated dates differ from the dry run; nothing was changed.`, 409);
  // 3. Keep everything needed to restore the plan, then remove it. Ledger
  // rows stay (they are the record of money received), unlinked.
  const snapshotDetail: RetiredSnapshot = {
    plan: {
      id: plan.id,
      billingDay: plan.billingDay,
      firstDueAt: plan.firstDueAt.toISOString(),
      monthlyMinor: plan.monthlyMinor,
      arrearsPartMinor: plan.arrearsPartMinor,
      changeAt: iso(plan.changeAt),
      nextMonthlyMinor: plan.nextMonthlyMinor,
      nextArrearsMinor: plan.nextArrearsMinor,
      openingArrearsMinor: plan.openingArrearsMinor,
      createdAt: plan.createdAt.toISOString(),
    },
    periods: plan.periods.map((period) => ({ id: period.id, periodMonth: period.periodMonth, dueAt: period.dueAt.toISOString(), amountMinor: period.amountMinor, arrearsPartMinor: period.arrearsPartMinor })),
    links: order.ledgerPayments.map((payment) => ({ paymentId: payment.id, periodId: payment.periodId })),
    before,
    after,
    eventIdsBefore: order.events.map((event) => event.id),
    catchUpEventIds: catchUpEvents.map((event) => event.id),
    termsLocked: !order.terms,
  };
  await auditSirah(tx, orderId, MIGRATION_ACTOR, STANDARD_PLAN_RETIRED_ACTION, snapshotDetail);
  await tx.sirahLedgerPayment.updateMany({ where: { orderId }, data: { periodId: null } });
  await tx.sirahPaymentPeriod.deleteMany({ where: { planId: plan.id } });
  await tx.sirahPaymentPlan.delete({ where: { id: plan.id } });
  return { ...result, applied: true };
}

/** Every order with a ledger plan, classified; with `apply`, standard ones are
 * moved off it. `orderIds` limits the run (tests, or one student at a time). */
export async function migrateStandardMonthlyPlans(options: { apply?: boolean; orderIds?: string[] } = {}) {
  const candidates = await prisma.sirahOrder.findMany({
    where: { paymentPlan: { isNot: null }, archivedAt: null, excludedAt: null, ...(options.orderIds ? { id: { in: options.orderIds } } : {}) },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  const rows: StandardPlanMigrationRow[] = [];
  for (const { id } of candidates) rows.push(await serializable((tx) => migrateOne(tx, id, options.apply === true)));
  const count = (classification: StandardPlanMigrationRow["classification"]) => rows.filter((item) => item.classification === classification).length;
  return {
    apply: options.apply === true,
    counts: { standard: count("standard"), bespoke: count("bespoke"), needsReview: count("needs-review"), skipped: count("skipped"), applied: rows.filter((item) => item.applied).length },
    rows,
  };
}

/** Undo the migration of one order: the plan, its periods and the ledger
 * links come back from the STANDARD_PLAN_RETIRED audit, the catch-up events
 * are removed and the order's dates and counts return to what they were.
 * Refused once the student has paid or changed since. */
export async function restoreStandardPlan(orderId: string, actor = MIGRATION_ACTOR) {
  return serializable(async (tx) => {
    await lockLedgerOrder(tx, orderId);
    const [latest] = await tx.sirahAudit.findMany({
      where: { orderId, action: { in: [STANDARD_PLAN_RETIRED_ACTION, STANDARD_PLAN_RESTORED_ACTION] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 1,
    });
    if (latest?.action !== STANDARD_PLAN_RETIRED_ACTION) throw new SirahError("This registration has no retired plan to restore.", 404);
    const snapshot = latest.detail as unknown as RetiredSnapshot;
    const order = await tx.sirahOrder.findUniqueOrThrow({ where: { id: orderId }, include: { paymentPlan: { select: { id: true } }, events: { select: { id: true } } } });
    const known = new Set([...snapshot.eventIdsBefore, ...snapshot.catchUpEventIds]);
    if (order.paymentPlan || !sameFields(fields(order), snapshot.after) || order.events.some((event) => !known.has(event.id)))
      throw new SirahError(`${order.reference} has changed since the migration; restore it by hand.`, 409);
    await tx.sirahPaymentEvent.deleteMany({ where: { orderId, id: { in: snapshot.catchUpEventIds } } });
    const { plan } = snapshot;
    await tx.sirahPaymentPlan.create({
      data: {
        id: plan.id,
        orderId,
        billingDay: plan.billingDay,
        firstDueAt: new Date(plan.firstDueAt),
        monthlyMinor: plan.monthlyMinor,
        arrearsPartMinor: plan.arrearsPartMinor,
        changeAt: date(plan.changeAt),
        nextMonthlyMinor: plan.nextMonthlyMinor,
        nextArrearsMinor: plan.nextArrearsMinor,
        openingArrearsMinor: plan.openingArrearsMinor,
        createdAt: new Date(plan.createdAt),
      },
    });
    for (const period of snapshot.periods)
      await tx.sirahPaymentPeriod.create({
        data: { id: period.id, planId: plan.id, periodMonth: period.periodMonth, dueAt: new Date(period.dueAt), amountMinor: period.amountMinor, arrearsPartMinor: period.arrearsPartMinor },
      });
    for (const link of snapshot.links) {
      if (!link.periodId) continue;
      const relinked = await tx.sirahLedgerPayment.updateMany({ where: { id: link.paymentId, orderId, periodId: null }, data: { periodId: link.periodId } });
      if (relinked.count !== 1) throw new SirahError(`${order.reference}: a ledger payment changed since the migration; restore it by hand.`, 409);
    }
    const b = snapshot.before;
    await tx.sirahOrder.update({
      where: { id: orderId },
      data: {
        paidCount: b.paidCount,
        paidMinor: b.paidMinor,
        cycleBillingDay: b.cycleBillingDay,
        cycleGraceDay: b.cycleGraceDay,
        cycleFirstDueAt: date(b.cycleFirstDueAt),
        programmeEnd: date(b.programmeEnd),
        nextBillingAt: date(b.nextBillingAt),
        accessEndsAt: date(b.accessEndsAt),
        ...(snapshot.termsLocked ? { terms: Prisma.DbNull } : {}),
        revision: { increment: 1 },
      },
    });
    await auditSirah(tx, orderId, actor, STANDARD_PLAN_RESTORED_ACTION, { restoredFrom: latest.id, catchUpEventIds: snapshot.catchUpEventIds });
    return { restored: true };
  });
}
