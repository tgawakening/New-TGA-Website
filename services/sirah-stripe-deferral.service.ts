/* The Stripe double-charge guard: when staff record or approve a manual
 * payment for a month of a student whose card subscription is still active,
 * the subscription's next charge moves past that month.
 *
 * Two steps, so a Stripe outage can never lose the instruction:
 *   1. requestStripeDeferral writes a request in the SAME transaction as the
 *      payment (an audit row: order, subscription, month paid).
 *   2. settleStripeDeferrals carries it out after the commit, and the
 *      maintenance sweep (every 30 minutes) retries anything still open.
 * Each request ends with exactly one closing audit row.
 *
 * Only trial_end is changed, without proration: no charge, credit or refund is
 * ever created. Running it twice is safe: the date comes from Stripe's own
 * next charge and the month paid (lib/sirah/stripe-deferral.ts), and work on
 * one order is serialised by locking its row. */
import "server-only";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { cycleDateLabel } from "@/lib/sirah/billing-cycle";
import { chargeMonth, isStripeSubscriptionId, PAID_MONTH, planDeferral } from "@/lib/sirah/stripe-deferral";
import { jsonValue, SirahError } from "./sirah-registration.service";

export const DEFERRAL_REQUESTED = "STRIPE_DEFERRAL_REQUESTED";
export const CHARGE_DEFERRED = "STRIPE_CHARGE_DEFERRED";
export const DEFERRAL_NOT_NEEDED = "STRIPE_DEFERRAL_NOT_NEEDED";
export const DEFERRAL_WITHDRAWN = "STRIPE_DEFERRAL_WITHDRAWN";
export const DEFERRAL_BLOCKED = "STRIPE_DEFERRAL_BLOCKED";

const REQUEST_PREFIX = "stripe-defer:";
const closingId = (requestId: string) => requestId.replace(REQUEST_PREFIX, "stripe-defer-closed:");
const blockedId = (requestId: string) => requestId.replace(REQUEST_PREFIX, "stripe-defer-blocked:");
/** A failing request is raised with staff once it is this old. */
const ALERT_AFTER_MS = 2 * 3600 * 1000;
const STRIPE_CALL = { timeout: 8000, maxNetworkRetries: 1 } as const;

type Tx = Prisma.TransactionClient;
type RequestDetail = { subscriptionId: string; month: string; source: string };
export type DeferralResult = {
  month: string;
  status: "DEFERRED" | "ALREADY_AFTER" | "NO_CHARGE" | "WAITING" | "BLOCKED" | "RETRY";
  message: string;
};

const monthName = (month: string) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T00:00:00Z`));

/** Ask for the card to skip a month just paid another way. Call inside the
 * transaction that records the payment. Does nothing, and returns false, for
 * an order with no live Stripe subscription. */
export async function requestStripeDeferral(
  tx: Tx,
  order: { id: string; providerSubscriptionId?: string | null; cancelledAt?: Date | null },
  input: { month: string; source: string; actor: string },
) {
  if (!isStripeSubscriptionId(order.providerSubscriptionId) || order.cancelledAt) return false;
  if (!PAID_MONTH.test(input.month)) throw new SirahError("Choose the month this payment covers.");
  const detail: RequestDetail = { subscriptionId: order.providerSubscriptionId, month: input.month, source: input.source };
  await tx.sirahAudit.create({
    data: { id: `${REQUEST_PREFIX}${randomUUID()}`, orderId: order.id, actor: input.actor, action: DEFERRAL_REQUESTED, detail: jsonValue(detail) },
  });
  return true;
}

async function openRequests(db: Tx, orderId?: string) {
  const requests = await db.sirahAudit.findMany({
    where: { id: { startsWith: REQUEST_PREFIX }, ...(orderId ? { orderId } : {}) },
    select: { id: true, orderId: true, detail: true, createdAt: true },
  });
  if (!requests.length) return [];
  const closed = new Set((await db.sirahAudit.findMany({
    where: { id: { in: requests.map((row) => closingId(row.id)) } },
    select: { id: true },
  })).map((row) => row.id));
  return requests
    .filter((row) => !closed.has(closingId(row.id)))
    .map((row) => ({ ...row, detail: row.detail as unknown as RequestDetail }))
    // Earliest month first: each one moves the charge on by its own month.
    .sort((a, b) => a.detail.month.localeCompare(b.detail.month) || a.id.localeCompare(b.id));
}

/** A recorded payment was removed or moved to another month: drop its request
 * if the card has not been moved yet. Returns true when it already has been,
 * since a charge is never brought forward automatically. */
export async function withdrawStripeDeferral(tx: Tx, orderId: string, source: string, actor: string) {
  const open = (await openRequests(tx, orderId)).filter((row) => row.detail.source === source);
  for (const row of open)
    await tx.sirahAudit.create({ data: { id: closingId(row.id), orderId, actor, action: DEFERRAL_WITHDRAWN, detail: jsonValue(row.detail) } });
  const moved = await tx.sirahAudit.findMany({ where: { orderId, action: CHARGE_DEFERRED }, select: { detail: true } });
  return moved.some((row) => (row.detail as { source?: unknown } | null)?.source === source);
}

async function settleOne(tx: Tx, request: Awaited<ReturnType<typeof openRequests>>[number], stripe: Stripe): Promise<DeferralResult> {
  const { subscriptionId, month, source } = request.detail;
  const close = (action: string, detail: Record<string, unknown>) =>
    tx.sirahAudit.create({
      data: { id: closingId(request.id), orderId: request.orderId, actor: "system:stripe-deferral", action, detail: jsonValue({ subscriptionId, month, source, ...detail }) },
    });
  const order = await tx.sirahOrder.findUniqueOrThrow({
    where: { id: request.orderId },
    select: { id: true, method: true, providerSubscriptionId: true },
  });
  // Staff ended or replaced this subscription since (a conversion clears it).
  if (order.providerSubscriptionId !== subscriptionId) {
    await close(DEFERRAL_NOT_NEEDED, { reason: "SUBSCRIPTION_REPLACED" });
    return { month, status: "NO_CHARGE", message: "The card subscription is no longer attached, so there was no charge to move." };
  }
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] }, STRIPE_CALL);
  if (sub.metadata?.sirahOrderId && sub.metadata.sirahOrderId !== order.id)
    throw new SirahError("Subscription ownership mismatch.");
  const periodEnd = sub.items?.data[0]?.current_period_end;
  const plan = planDeferral(
    {
      status: sub.status,
      nextCharge: typeof periodEnd === "number" ? new Date(periodEnd * 1000) : null,
      cancelAt: sub.cancel_at ? new Date(sub.cancel_at * 1000) : null,
      cancelAtPeriodEnd: sub.cancel_at_period_end === true,
    },
    month,
  );
  if (plan.kind === "BLOCKED") throw new DeferralBlocked(plan.reason);
  if (plan.kind === "WAIT")
    return {
      month, status: "WAITING",
      message: `The card will still be charged on ${cycleDateLabel(plan.nextCharge)} for an earlier month. ${monthName(month)}'s charge is skipped once that one has gone through.`,
    };
  if (plan.kind === "NO_CHARGE") {
    await close(DEFERRAL_NOT_NEEDED, { reason: "NO_FURTHER_CHARGE" });
    return { month, status: "NO_CHARGE", message: "The card subscription has no further charge, so there was nothing to move." };
  }
  if (plan.kind === "ALREADY_AFTER") {
    // The charge date passed just before this payment was recorded: Stripe has
    // already made that month's invoice and collects it within the hour.
    const invoice = typeof sub.latest_invoice === "object" ? sub.latest_invoice : null;
    if (invoice && ["draft", "open"].includes(invoice.status ?? "") && invoice.amount_due > 0 && chargeMonth(new Date(invoice.created * 1000)) === month)
      throw new DeferralBlocked(`Stripe has already issued the card invoice for ${monthName(month)} and may collect it.`);
    // Moved by an earlier run whose database write was lost: record it now.
    const recovered = sub.metadata?.sirahDeferredMonth === month && !(await alreadyDeferred(tx, order.id, subscriptionId, month));
    await close(recovered ? CHARGE_DEFERRED : DEFERRAL_NOT_NEEDED, { reason: recovered ? "RECOVERED" : "ALREADY_AFTER", to: plan.nextCharge });
    return recovered
      ? { month, status: "DEFERRED", message: `The card will not be charged for ${monthName(month)}. Its next charge is ${cycleDateLabel(plan.nextCharge)}.` }
      : { month, status: "ALREADY_AFTER", message: `The card's next charge is already after ${monthName(month)} (${cycleDateLabel(plan.nextCharge)}), so nothing was moved. If the card also paid ${monthName(month)}, the student has paid twice: check their payments.` };
  }
  const trialEnd = Math.floor(plan.to.getTime() / 1000);
  const updated = await stripe.subscriptions.update(
    subscriptionId,
    { trial_end: trialEnd, proration_behavior: "none", metadata: { sirahDeferredMonth: month } },
    { ...STRIPE_CALL, idempotencyKey: `sirah-defer:${subscriptionId}:${month}:${periodEnd}:${trialEnd}` },
  );
  if (updated.trial_end !== trialEnd) throw new SirahError("Stripe did not confirm the new charge date.", 502);
  // A card order's next date is Stripe's; a manual order keeps its own schedule.
  if (order.method === "STRIPE")
    await tx.sirahOrder.updateMany({
      where: { id: order.id, providerSubscriptionId: subscriptionId, cancelledAt: null },
      data: { nextBillingAt: plan.to },
    });
  await close(CHARGE_DEFERRED, { from: plan.from, to: plan.to });
  return { month, status: "DEFERRED", message: `The card will not be charged for ${monthName(month)}. Its next charge moved from ${cycleDateLabel(plan.from)} to ${cycleDateLabel(plan.to)}.` };
}

async function alreadyDeferred(tx: Tx, orderId: string, subscriptionId: string, month: string) {
  const rows = await tx.sirahAudit.findMany({ where: { orderId, action: CHARGE_DEFERRED }, select: { detail: true } });
  return rows.some(({ detail }) => {
    const done = detail as Partial<RequestDetail> | null;
    return done?.subscriptionId === subscriptionId && done.month === month;
  });
}

class DeferralBlocked extends Error {}

/** Tell staff once that a student may be charged for a month already paid. */
async function raise(request: { id: string; orderId: string }, month: string, reason: string) {
  const { queueSirahNotice, dispatchSirahNotifications } = await import("./sirah-notifications.service");
  const raised = await prisma.$transaction(async (tx) => {
    if (await tx.sirahAudit.findUnique({ where: { id: blockedId(request.id) }, select: { id: true } })) return false;
    await tx.sirahAudit.create({
      data: { id: blockedId(request.id), orderId: request.orderId, actor: "system:stripe-deferral", action: DEFERRAL_BLOCKED, detail: jsonValue({ month, reason }) },
    });
    await queueSirahNotice(tx, request.orderId, "CARD_DEFERRAL", request.id,
      `${monthName(month)} was paid manually, but the card's next charge could not be moved. ${reason} Check the subscription in Stripe so the student is not charged twice.`);
    return true;
  });
  if (raised) await dispatchSirahNotifications(request.orderId).catch(() => {});
}

/** Carry out an order's open requests, earliest month first. Never throws: a
 * request that cannot be carried out stays open for the sweep, and the
 * payment it follows is already recorded. */
export async function settleStripeDeferrals(orderId: string, stripeOverride?: Stripe, now = new Date()): Promise<DeferralResult[]> {
  const results: DeferralResult[] = [];
  let stripe: Stripe | undefined;
  for (const { id } of await openRequests(prisma, orderId)) {
    let current: Awaited<ReturnType<typeof openRequests>>[number] | undefined;
    try {
      if (!stripe) {
        // Loaded lazily: the online service imports the confirmation service, which calls this one.
        const { stripeClient, verifyStripeMerchant } = await import("./sirah-online.service");
        const client = stripeOverride || stripeClient();
        await verifyStripeMerchant(client);
        stripe = client;
      }
      const client = stripe;
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM SirahOrder WHERE id = ${orderId} FOR UPDATE`;
        // Re-read under the lock: another run may have just finished it.
        current = (await openRequests(tx, orderId)).find((row) => row.id === id);
        return current ? settleOne(tx, current, client) : null;
      }, { isolationLevel: "ReadCommitted", maxWait: 10000, timeout: 40000 });
      if (result) results.push(result);
      if (result?.status === "WAITING") continue;
    } catch (error) {
      const request = current ?? (await openRequests(prisma, orderId)).find((row) => row.id === id);
      if (!request) continue;
      const { month } = request.detail;
      const blocked = error instanceof DeferralBlocked;
      const reason = blocked || error instanceof SirahError ? (error as Error).message : "Stripe could not be reached.";
      console.error("[stripe-deferral] not moved", orderId, month, error instanceof Error ? error.name : "error");
      if (blocked || now.getTime() - request.createdAt.getTime() > ALERT_AFTER_MS) await raise(request, month, reason).catch(() => {});
      results.push({
        month, status: blocked ? "BLOCKED" : "RETRY",
        message: `The payment is recorded, but the card's next charge has NOT been moved yet. ${reason} ${blocked ? "Check the subscription in Stripe: the student could be charged twice." : "It is retried automatically every 30 minutes."}`,
      });
      // Later months depend on this one being settled first.
      break;
    }
  }
  return results;
}

/** Retry every open request (the maintenance sweep). */
export async function sweepStripeDeferrals(stripe?: Stripe, now = new Date()) {
  const orderIds = [...new Set((await openRequests(prisma)).map((row) => row.orderId))];
  const counts: Record<string, number> = {};
  for (const orderId of orderIds)
    for (const result of await settleStripeDeferrals(orderId, stripe, now)) counts[result.status] = (counts[result.status] ?? 0) + 1;
  return { orders: orderIds.length, ...counts };
}
