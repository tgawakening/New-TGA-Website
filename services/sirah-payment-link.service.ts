/* Payment links sent to students on WhatsApp: the editable message, who was
 * sent one and when, and where a student's link leads. Nothing here changes a
 * payment, a fee or access. */
import "server-only";
import type Stripe from "stripe";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { FullAdminActor, StaffActor } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { isAdminCustomOrder } from "@/lib/sirah/admin-custom";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { paysPlanByReceipt } from "@/lib/sirah/plan-activation";
import { settlementSessionMatches } from "@/lib/sirah/settlement-check";
import {
  DEFAULT_CARD_PAYMENT_LINK_MESSAGE, DEFAULT_PAYMENT_LINK_MESSAGE, parsePaymentLinkMessage,
  paymentLinkApplies, PaymentLinkMessageError, whatsappDigits, type PaymentLinkMessages,
} from "@/lib/sirah/payment-link";
import { stripeClient, verifyStripeMerchant } from "./sirah-online.service";
import { auditSirah, SirahError } from "./sirah-registration.service";

const ROW = "current";

/** For the student list: the saved wording, or the defaults if none is saved
 * or it cannot be read, so the list never fails on this. */
export async function paymentLinkMessages(): Promise<PaymentLinkMessages> {
  try {
    const row = await prisma.sirahPaymentLinkSettings.findUnique({ where: { id: ROW }, select: { message: true, cardMessage: true } });
    if (row) return row;
  } catch (error) {
    console.error("[payment-link] message unavailable", error instanceof Error ? error.name : "error");
  }
  return { message: DEFAULT_PAYMENT_LINK_MESSAGE, cardMessage: DEFAULT_CARD_PAYMENT_LINK_MESSAGE };
}

export async function adminPaymentLinkSettings() {
  const row = await prisma.sirahPaymentLinkSettings.findUnique({ where: { id: ROW } });
  return {
    revision: row?.revision ?? 0,
    message: row?.message ?? DEFAULT_PAYMENT_LINK_MESSAGE,
    cardMessage: row?.cardMessage ?? DEFAULT_CARD_PAYMENT_LINK_MESSAGE,
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

export async function savePaymentLinkSettings(actor: FullAdminActor, body: Record<string, unknown>) {
  let input: PaymentLinkMessages;
  try {
    input = {
      message: parsePaymentLinkMessage(body.message, "message"),
      cardMessage: parsePaymentLinkMessage(body.cardMessage, "card message"),
    };
  } catch (error) {
    if (error instanceof PaymentLinkMessageError) throw new SirahError(error.message);
    throw error;
  }
  const revision = Number(body.revision);
  const stale = () => new SirahError("This message was changed by someone else. Reload the page and try again.", 409);
  await prisma.$transaction(async (tx) => {
    const before = await tx.sirahPaymentLinkSettings.findUnique({ where: { id: ROW } });
    if ((before?.revision ?? 0) !== revision) throw stale();
    const data = { ...input, updatedBy: actor.label.slice(0, 320), revision: revision + 1 };
    const saved = before
      ? await tx.sirahPaymentLinkSettings.updateMany({ where: { id: ROW, revision }, data })
      : await tx.sirahPaymentLinkSettings.createMany({ data: [{ id: ROW, ...data }], skipDuplicates: true });
    if (!saved.count) throw stale();
    await recordAdminAction(actor, {
      action: "PAYMENT_LINK_MESSAGE_SAVED",
      targetType: "sirah_settings",
      targetId: "payment-link",
      details: { after: input },
    }, tx);
  });
  return adminPaymentLinkSettings();
}

/** Staff opened WhatsApp with this student's link: who and when, latest first
 * kept on the order, every one kept in its audit history. Like the group
 * marker it leaves `revision` alone, so no payment action has to reload. */
export async function recordPaymentLinkSent(orderId: string, actor: StaffActor, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.sirahOrder.findFirst({
      where: { id: orderId, course: { slug: SIRAH_SLUG }, archivedAt: null },
      select: {
        id: true, phoneE164: true, archivedAt: true, pricingVersion: true, amountMinor: true, method: true, paymentState: true,
        enrolmentState: true, cancelledAt: true, accessEndsAt: true, leftType: true, leftReason: true, paymentLinkSentAt: true,
      },
    });
    if (!order) throw new SirahError("Registration not found.", 404);
    if (!paymentLinkApplies(order, now)) throw new SirahError("This student has nothing to pay, so no payment link is sent.", 409);
    if (!whatsappDigits(order.phoneE164)) throw new SirahError("This student has no valid WhatsApp number.", 409);
    const sent = { paymentLinkSentAt: now, paymentLinkSentBy: (actor.email ?? actor.label).slice(0, 320) };
    await tx.sirahOrder.update({ where: { id: order.id }, data: sent });
    await auditSirah(tx, order.id, actor.label, "PAYMENT_LINK_SENT", {
      channel: "WHATSAPP",
      previouslySentAt: order.paymentLinkSentAt?.toISOString() ?? null,
    });
    await recordAdminAction(actor, { action: "PAYMENT_LINK_SENT", targetType: "sirah_order", targetId: order.id }, tx);
    return sent;
  });
}

const PAGE_ORDER = {
  id: true, plan: true, method: true, paymentState: true, enrolmentState: true, cancelledAt: true, paymentPlan: { select: { id: true } }, paidCount: true, pricingVersion: true, discount: true, providerOrderId: true, checkoutToken: true,
} satisfies Prisma.SirahOrderSelect;
type PageOrder = Prisma.SirahOrderGetPayload<{ select: typeof PAGE_ORDER }>;

/** The card link staff already issued for this order (a custom payment link or
 * a balance link) while Stripe still has it open. Read only: nothing is
 * created, so the student can never be given a second charge here. */
async function openIssuedCardLink(order: PageOrder, stripeOverride?: Stripe): Promise<string | null> {
  const settlement = await prisma.sirahSettlement.findFirst({
    where: { orderId: order.id, status: "PENDING", stripeSessionId: { not: null }, expiresAt: { gt: new Date() } },
  });
  const custom = isAdminCustomOrder(order) && order.method === "STRIPE" && order.paymentState === "PROCESSING" && order.checkoutToken
    ? order.providerOrderId
    : null;
  const sessionId = settlement?.stripeSessionId ?? custom;
  if (!sessionId) return null;
  const stripe = stripeOverride ?? stripeClient();
  await verifyStripeMerchant(stripe);
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const own = settlement
    ? settlementSessionMatches(settlement, session)
    : session.metadata?.sirahOrderId === order.id && session.metadata.checkoutToken === order.checkoutToken;
  return own && session.status === "open" ? session.url : null;
}

/** Where a student's payment link leads, decided when they open it, so one
 * stable link works every month: an open card link staff issued; the
 * registration page for a first payment (bank details and receipt upload, or
 * card checkout); otherwise "Pay this month" on their account. Null when the
 * order is not theirs. */
export async function paymentLinkDestination(orderId: string, userId: string, stripeOverride?: Stripe) {
  const order = await prisma.sirahOrder.findFirst({
    where: { id: orderId, userId, course: { slug: SIRAH_SLUG }, archivedAt: null },
    select: PAGE_ORDER,
  });
  if (!order) return null;
  const issued = await openIssuedCardLink(order, stripeOverride).catch((error: unknown) => {
    console.error("[payment-link] issued card link unavailable", error instanceof Error ? error.name : "error");
    return null;
  });
  if (issued) return issued;
  return order.paidCount < 1 && !paysPlanByReceipt(order, !!order.paymentPlan) ? `/seerah/register?order=${encodeURIComponent(order.id)}` : "/dashboard#payments";
}
