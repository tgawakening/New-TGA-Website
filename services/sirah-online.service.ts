import "server-only";
import { publicSirahCohort, cohortAllowsPayment } from "./sirah-cohort.service";
import { sirahAccessConsentsComplete, type SirahAccessConsents } from "@/lib/sirah/access-consent";
import { paypalPlanIssue } from "@/lib/sirah/paypal-plan";
import { sirahOriginAllowed } from "@/lib/sirah/origin";
import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import type { SirahOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  SIRAH_TITLE,
  minorToDecimal,
  decimalToMinor,
  type SirahPlan,
} from "@/lib/sirah/catalog";
import { methodAvailable, termsFor, paypalMonthlyPlanId } from "@/lib/sirah/config";
import {
  addCycles,
  CYCLE_PAYMENTS,
  cycleDateLabel,
  cycleGraceEnd,
  cycleProgrammeEnd,
  orderCycle,
  startCycle,
} from "@/lib/sirah/billing-cycle";
import { sirahBillingCycle } from "./sirah-billing-cycle.service";
import { withDiscountTerms } from "@/lib/sirah/discount-terms";
import { assertCardDiscountRedeemable } from "@/lib/sirah/manual-discount";
import {
  isAdminCustomOrder,
  studentPriceChangeRefusal,
  unsettledCheckoutResetData,
} from "@/lib/sirah/admin-custom";
import {
  ownedSirahOrder,
  auditSirah,
  SirahError,
} from "./sirah-registration.service";
import {
  addMonthsClamped,
  serializable,
  confirmSirahPayment,
} from "./sirah-confirmation.service";
import {
  queueSirahNotice,
  dispatchSirahNotifications,
} from "./sirah-notifications.service";
const appUrl = () =>
  (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/$/,
    "",
  );
export function stripeClient() {
  if (!process.env.SIRAH_STRIPE_SECRET_KEY)
    throw new SirahError("Stripe is not configured.", 503);
  return new Stripe(process.env.SIRAH_STRIPE_SECRET_KEY);
}
export async function verifyStripeMerchant(stripe: Stripe) {
  const account = await stripe.accounts.retrieve();
  if (account.id !== process.env.SIRAH_STRIPE_ACCOUNT_ID)
    throw new SirahError(
      "Stripe merchant identity does not match the configured account.",
    );
  if (account.charges_enabled === false)
    throw new SirahError("The configured Stripe merchant cannot accept charges.", 503);
}
const paypalBase = () =>
  process.env.PAYPAL_ENV === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
async function paypalToken() {
  const r = await fetch(`${paypalBase()}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.PAYPAL_CLIENT_ID || ""}:${process.env.PAYPAL_CLIENT_SECRET || ""}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) throw new SirahError("PayPal authentication failed.", 502);
  return (await r.json()).access_token as string;
}
export async function paypalRequest(
  path: string,
  method = "GET",
  body?: unknown,
  key?: string,
) {
  const token = await paypalToken();
  const response = await fetch(`${paypalBase()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(key ? { "PayPal-Request-Id": key } : {}),
      Prefer: "return=representation",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok)
    throw new SirahError(
      `PayPal ${method} request failed (${response.status}).`,
      502,
    );
  return response.status === 204 ? null : await response.json();
}
export function paypalDecimal(amount: number, currency: string) {
  if (currency === "HUF") {
    if (amount % 100)
      throw new SirahError("PayPal does not support this amount's precision.");
    return String(amount / 100);
  }
  return minorToDecimal(amount, currency);
}
export async function startSirahCheckout(
  id: string,
  userId: string,
  revision: number,
  acceptedVersion: string,
  stripeOverride?: Stripe,
  requestedReturnOrigin?: string,
  accessConsents: SirahAccessConsents = {},
) {
  if (
    requestedReturnOrigin &&
    !sirahOriginAllowed(requestedReturnOrigin, appUrl(), appUrl())
  )
    throw new SirahError("This payment return address is not approved.", 403);
  const checkoutBase = requestedReturnOrigin || appUrl();
  let order = await ownedSirahOrder(id, userId);
  // Admin custom-price orders are paid only through the link the team issued.
  const locked = studentPriceChangeRefusal(order);
  if (locked) throw new SirahError(locked, 409);
  if (!["STRIPE", "PAYPAL"].includes(order.method || ""))
    throw new SirahError("Select an available online method first.");
  const method = order.method as "STRIPE" | "PAYPAL";
  if (
    !methodAvailable(
      method,
      order.countryCode,
      order.currency,
      order.plan as SirahPlan,
      { id: order.id, amountMinor: order.amountMinor },
    )
  )
    throw new SirahError("This checkout route is not currently enabled.");
  const terms = termsFor(order.plan as SirahPlan, order.countryCode);
  // A personal card discount carries its own terms version (":card-<amount>-v1"),
  // the exact one the student was shown and accepted. Without a discount this
  // is the catalogue version, as before.
  const expectedVersion = withDiscountTerms(terms, order.discount, order.currency)?.version;
  if (
    !terms ||
    expectedVersion !== acceptedVersion ||
    (order.terms as { version?: string } | null)?.version !== expectedVersion
  )
    throw new SirahError("Review and accept the current payment terms.");
  // Card codes complete without staff review: re-check the saved code is still
  // active and under its redemption limit before opening a Stripe session.
  if (method === "STRIPE") await assertCardDiscountRedeemable(order.discount);
  const cohort = await publicSirahCohort();
  if (!cohortAllowsPayment(terms, cohort))
    throw new SirahError("The first paid teaching date is pending owner confirmation. Payment remains closed.");
  if (terms.requiresConfirmedCommencement &&
      (order.terms as { cohortCommencementDate?: string } | null)?.cohortCommencementDate !== cohort.commencementDate)
    throw new SirahError("The course commencement date changed. Review the date and select your payment route again before checkout.", 409);
  if (!sirahAccessConsentsComplete(terms, accessConsents))
    throw new SirahError("Please make the separate service-start and recording-access choices before checkout.");
  if (order.paymentState !== "PROCESSING") {
    const token = randomUUID();
    const result = await prisma.sirahOrder.updateMany({
      where: {
        id,
        userId,
        revision,
        paymentState: { in: ["UNPAID", "FAILED"] },
        providerOrderId: null,
        providerSubscriptionId: null,
      },
      data: {
        checkoutToken: token,
        paymentState: "PROCESSING",
        revision: { increment: 1 },
      },
    });
    if (result.count !== 1)
      throw new SirahError(
        "This order has changed or is already paid. Reload to continue.",
        409,
      );
    order = await ownedSirahOrder(id, userId);
    await prisma.$transaction((tx) =>
      auditSirah(tx, id, `student:${userId}`, "TERMS_ACCEPTED", {
        version: acceptedVersion,
        earlyServiceRequested: accessConsents.earlyServiceRequested === true,
        digitalContentConsented: accessConsents.digitalContentConsented === true,
        earlyServiceRequestText: terms.earlyServiceRequestText || null,
        digitalContentConsentText: terms.digitalContentConsentText || null,
        checkoutToken: token,
      }),
    );
  }
  if (!order.checkoutToken)
    throw new SirahError("Checkout is awaiting reconciliation.", 409);
  // A saved provider reference is retrieved, never recreated after an
  // idempotency key expires. Unknown attempts require reconciliation after 20h.
  if (method === "STRIPE" && order.providerOrderId) {
    const stripe = stripeOverride || stripeClient();
    await verifyStripeMerchant(stripe);
    const existing = await stripe.checkout.sessions.retrieve(
      order.providerOrderId,
    );
    if (
      existing.metadata?.sirahOrderId !== order.id ||
      existing.metadata.checkoutToken !== order.checkoutToken
    )
      throw new SirahError("Checkout ownership mismatch.");
    if (existing.payment_status === "paid") {
      await verifySirahStripeSession(order.id, existing.id, stripe);
      return { url: `${checkoutBase}/seerah/register?order=${order.id}` };
    }
    if (existing.status === "expired")
      throw new SirahError(
        "This checkout has expired. Close the unpaid checkout before changing payment method.",
        409,
      );
    if (!existing.url)
      throw new SirahError(
        "The provider is processing the payment. Check verified status instead.",
        409,
      );
    return { url: existing.url };
  }
  if (
    method === "PAYPAL" &&
    (order.providerOrderId || order.providerSubscriptionId)
  ) {
    const existing = await paypalRequest(
      order.providerOrderId
        ? `/v2/checkout/orders/${order.providerOrderId}`
        : `/v1/billing/subscriptions/${order.providerSubscriptionId}`,
    );
    const url = existing.links?.find(
      (link: { rel: string }) => link.rel === "approve",
    )?.href;
    return {
      url:
        url ||
        `${checkoutBase}/seerah/register?order=${order.id}&payment=processing`,
    };
  }
  const attempt = await prisma.sirahAudit.findFirst({
    where: { orderId: order.id, action: "TERMS_ACCEPTED" },
    orderBy: { createdAt: "desc" },
  });
  if (
    Date.now() - (attempt?.createdAt || order.updatedAt).getTime() >
    20 * 3600000
  ) {
    await prisma.$transaction((tx) =>
      queueSirahNotice(tx, order.id, "CHECKOUT_REVIEW", order.checkoutToken!),
    );
    await dispatchSirahNotifications(order.id).catch(() => {});
    throw new SirahError(
      "The earlier checkout needs provider reconciliation. A duplicate payment has not been created.",
      409,
    );
  }
  const returnUrl = `${checkoutBase}/seerah/register?order=${order.id}&payment=processing`;
  if (method === "STRIPE") {
    const stripe = stripeOverride || stripeClient();
    await verifyStripeMerchant(stripe);
    // Cohort billing cycle: the recurring charge starts on the student's
    // first renewal (a billing day, lib/sirah/billing-cycle.ts) and repeats on
    // that day every month. The first month is charged in full now as a
    // one-off line on the first invoice. Stored before the session is
    // created, so confirmation uses exactly what Stripe was sent.
    const cycle =
      order.plan === "MONTHLY" && order.paidCount === 0
        ? startCycle(new Date(), await sirahBillingCycle())
        : null;
    if (cycle) {
      const saved = await prisma.sirahOrder.updateMany({
        where: { id, checkoutToken: order.checkoutToken, paidCount: 0 },
        data: {
          cycleBillingDay: cycle.cycleBillingDay,
          cycleGraceDay: cycle.cycleGraceDay,
          cycleFirstDueAt: cycle.cycleFirstDueAt,
        },
      });
      if (saved.count !== 1)
        throw new SirahError("Checkout changed before it was created.", 409);
    }
    const session = await stripe.checkout.sessions.create(
      {
        // Keep TGA as the seller; account defaults must not opt this existing
        // integration into Stripe's separate Managed Payments merchant model.
        ...{ managed_payments: { enabled: false } },
        excluded_payment_method_types: ["paypal"],
        mode: order.plan === "ANNUAL" ? "payment" : "subscription",
        client_reference_id: order.id,
        success_url: `${returnUrl}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${checkoutBase}/seerah/register?order=${order.id}`,
        metadata: {
          sirahOrderId: order.id,
          checkoutToken: order.checkoutToken,
        },
        ...(order.plan === "ANNUAL"
          ? {
              payment_intent_data: {
                metadata: {
                  sirahOrderId: order.id,
                  checkoutToken: order.checkoutToken,
                },
              },
            }
          : {}),
        ...(order.plan === "MONTHLY"
          ? {
              subscription_data: {
                metadata: {
                  sirahOrderId: order.id,
                  checkoutToken: order.checkoutToken,
                },
                // trial_end, not billing_cycle_anchor: an anchor may not be
                // later than the next natural billing date, and a late-month
                // joiner's first renewal can be ~45 days away. The recurring
                // charge then starts on the first renewal and repeats monthly.
                ...(cycle
                  ? {
                      trial_end: Math.floor(
                        cycle.cycleFirstDueAt.getTime() / 1000,
                      ),
                    }
                  : {}),
              },
            }
          : {}),
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: order.currency.toLowerCase(),
              unit_amount: order.amountMinor,
              product_data: { name: SIRAH_TITLE },
              ...(order.plan === "MONTHLY"
                ? { recurring: { interval: "month" as const } }
                : {}),
            },
          },
          ...(cycle
            ? [
                {
                  quantity: 1,
                  price_data: {
                    currency: order.currency.toLowerCase(),
                    unit_amount: order.amountMinor,
                    product_data: {
                      name: `${SIRAH_TITLE} · first month (to ${cycleDateLabel(cycle.cycleFirstDueAt)})`,
                    },
                  },
                },
              ]
            : []),
        ],
      },
      { idempotencyKey: `sirah:${order.checkoutToken}` },
    );
    await prisma.sirahOrder.updateMany({
      where: { id, checkoutToken: order.checkoutToken },
      data: {
        providerOrderId: session.id,
        ...(typeof session.subscription === "string"
          ? { providerSubscriptionId: session.subscription }
          : {}),
      },
    });
    return { url: session.url };
  }
  if (order.plan === "ANNUAL") {
    const payment = await paypalRequest(
      "/v2/checkout/orders",
      "POST",
      {
        intent: "CAPTURE",
        purchase_units: [
          {
            reference_id: order.id,
            custom_id: order.id,
            payee: { merchant_id: process.env.SIRAH_PAYPAL_MERCHANT_ID },
            amount: {
              currency_code: order.currency,
              value: paypalDecimal(order.amountMinor, order.currency),
            },
            description: SIRAH_TITLE,
          },
        ],
        application_context: {
          return_url: returnUrl,
          cancel_url: `${checkoutBase}/seerah/register?order=${order.id}`,
        },
      },
      `sirah-${order.checkoutToken}`,
    );
    await prisma.sirahOrder.updateMany({
      where: { id, checkoutToken: order.checkoutToken },
      data: { providerOrderId: payment.id },
    });
    return {
      url: payment.links?.find((l: { rel: string }) => l.rel === "approve")
        ?.href,
    };
  }
  let planId = order.providerPlanId;
  const expectedPlan = {
    productId: process.env.SIRAH_PAYPAL_PRODUCT_ID || "",
    currency: order.currency,
    amountMinor: order.amountMinor,
  };
  const preferredPlanId = paypalMonthlyPlanId(order.countryCode, order.currency);
  if (!planId) {
    if (!preferredPlanId)
      throw new SirahError("A verified reusable PayPal plan is not configured for this currency.", 409);
    const preferred = await paypalRequest(
      `/v1/billing/plans/${encodeURIComponent(preferredPlanId)}`,
    );
    const preferredIssue = paypalPlanIssue(preferred, expectedPlan);
    if (preferredIssue || preferred.id !== preferredPlanId)
      throw new SirahError(preferredIssue || "Preferred plan identity mismatch.", 409);
    planId = preferredPlanId;
  }
  const plan = await paypalRequest(
    `/v1/billing/plans/${encodeURIComponent(planId!)}`,
  );
  const issue = paypalPlanIssue(plan, expectedPlan);
  if (issue || plan.id !== planId)
    throw new SirahError(issue || "PayPal plan identity mismatch.");
  if (!order.providerPlanId)
    await prisma.$transaction(async (tx) => {
      const selected = await tx.sirahOrder.updateMany({
        where: { id, checkoutToken: order.checkoutToken },
        data: { providerPlanId: planId },
      });
      if (selected.count !== 1)
        throw new SirahError(
          "Checkout changed before the plan was selected.",
          409,
        );
      await auditSirah(tx, id, `student:${userId}`, "PAYPAL_PLAN_SELECTED", {
        planId,
        reused: true,
      });
    });
  const subscription = await paypalRequest(
    "/v1/billing/subscriptions",
    "POST",
    {
      plan_id: planId,
      custom_id: order.id,
      application_context: {
        brand_name: "The Global Awakening",
        return_url: returnUrl,
        cancel_url: `${checkoutBase}/seerah/register?order=${order.id}`,
        shipping_preference: "NO_SHIPPING",
        user_action: "SUBSCRIBE_NOW",
      },
    },
    `sub-${order.checkoutToken}`,
  );
  await prisma.sirahOrder.updateMany({
    where: { id, checkoutToken: order.checkoutToken },
    data: { providerSubscriptionId: subscription.id },
  });
  return {
    url: subscription.links?.find((l: { rel: string }) => l.rel === "approve")
      ?.href,
  };
}
/** Does a trial end fall on one of the order's own cycle dates? */
function onCycleSchedule(trialEnd: number | null, cycle: NonNullable<ReturnType<typeof orderCycle>>) {
  return Array.from({ length: CYCLE_PAYMENTS }, (_, n) => addCycles(cycle.firstDue, n, cycle))
    .some((due) => trialEnd === Math.floor(due.getTime() / 1000));
}
export async function verifySirahStripeSession(
  orderId: string,
  sessionId: string,
  stripe = stripeClient(),
): Promise<{ state: string; settlementPending?: boolean }> {
  const order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: orderId },
  });
  if (order.method !== "STRIPE") throw new SirahError("Wrong provider.");
  await verifyStripeMerchant(stripe);
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (
    session.metadata?.sirahOrderId !== order.id ||
    session.metadata?.checkoutToken !== order.checkoutToken ||
    session.client_reference_id !== order.id ||
    (order.providerOrderId && session.id !== order.providerOrderId)
  )
    throw new SirahError("Stripe session ownership mismatch.");
  if (!order.providerOrderId)
    await prisma.sirahOrder.updateMany({
      where: {
        id: order.id,
        checkoutToken: order.checkoutToken,
        providerOrderId: null,
      },
      data: { providerOrderId: session.id },
    });
  if (session.payment_status !== "paid" || session.status !== "complete")
    // "complete" status with an unpaid/processing payment = genuinely settling;
    // an "open"/"expired" session means the student has not completed checkout.
    return { state: "PROCESSING", settlementPending: session.status === "complete" };
  if (
    session.currency?.toUpperCase() !== order.currency ||
    session.amount_total !== order.amountMinor
  )
    throw new SirahError("Stripe amount or currency mismatch.");
  if (order.plan === "ANNUAL") {
    if (session.mode !== "payment" || session.subscription)
      throw new SirahError("Annual orders must not create recurring billing.");
    const intent =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id;
    if (!intent)
      throw new SirahError("Payment settlement is not yet available.");
    await confirmSirahPayment({
      orderId,
      eventId: `stripe:payment:${intent}`,
      provider: "STRIPE",
      amountMinor: session.amount_total,
      currency: order.currency,
      actor: "provider:stripe",
    });
  } else {
    if (session.mode !== "subscription")
      throw new SirahError("Wrong Stripe billing mode.");
    const subId =
      typeof session.subscription === "string"
        ? session.subscription
        : session.subscription?.id;
    if (!subId) throw new SirahError("Subscription is not available yet.");
    const sub = await stripe.subscriptions.retrieve(subId);
    if (
      sub.metadata.sirahOrderId !== order.id ||
      sub.metadata.checkoutToken !== order.checkoutToken
    )
      throw new SirahError("Subscription ownership mismatch.");
    // The order follows the cohort cycle only if Stripe really bills it that
    // way: its trial must end on the stored first renewal. Otherwise (e.g. an
    // admin-issued link paid instead of the student's own checkout) Stripe
    // renews on the anniversary, and so must our dates. The trial end is a later
    // cycle date once the card has skipped a month paid another way
    // (services/sirah-stripe-deferral.service.ts); it is the same schedule.
    const stored = orderCycle(order);
    const cycle =
      stored && onCycleSchedule(sub.trial_end, stored)
        ? stored
        : null;
    const end =
      order.programmeEnd ||
      (cycle
        ? cycleProgrammeEnd(cycle.firstDue, cycle)
        : addMonthsClamped(new Date(sub.start_date * 1000), 12));
    await stripe.subscriptions.update(
      subId,
      {
        cancel_at: Math.floor(end.getTime() / 1000),
        proration_behavior: "none",
      },
      { idempotencyKey: `sirah-end:${order.id}` },
    );
    await prisma.sirahOrder.update({
      where: { id: order.id },
      data: {
        providerSubscriptionId: subId,
        providerCustomerId:
          typeof sub.customer === "string" ? sub.customer : sub.customer.id,
        programmeStart: new Date(sub.start_date * 1000),
        programmeEnd: end,
        ...(stored && !cycle
          ? { cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null }
          : {}),
      },
    });
    const invoiceId =
      typeof session.invoice === "string"
        ? session.invoice
        : session.invoice?.id;
    if (!invoiceId) return { state: "PROCESSING", settlementPending: true };
    await verifySirahStripeInvoice(order.id, invoiceId, stripe);
  }
  return { state: "PAID" };
}
export async function verifySirahStripeInvoice(
  orderId: string,
  invoiceId: string,
  stripe = stripeClient(),
) {
  await verifyStripeMerchant(stripe);
  const order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: orderId },
  });
  const invoice = await stripe.invoices.retrieve(invoiceId);
  const subscription = invoice.parent?.subscription_details?.subscription;
  const subId =
    typeof subscription === "string" ? subscription : subscription?.id;
  if (!subId || subId !== order.providerSubscriptionId)
    throw new SirahError("Invoice does not belong to this subscription.");
  if (
    invoice.status !== "paid" ||
    invoice.amount_paid !== order.amountMinor ||
    invoice.currency.toUpperCase() !== order.currency
  )
    throw new SirahError(
      "Invoice is not settled for the locked amount and currency.",
    );
  await confirmSirahPayment({
    orderId,
    eventId: `stripe:invoice:${invoice.id}`,
    provider: "STRIPE",
    amountMinor: invoice.amount_paid,
    currency: invoice.currency.toUpperCase(),
    actor: "provider:stripe",
  });
  const subscriptionRecord = await stripe.subscriptions.retrieve(subId);
  const periodEnd = subscriptionRecord.items?.data[0]?.current_period_end;
  if (typeof periodEnd === "number")
    await prisma.sirahOrder.updateMany({
      where: {
        id: orderId,
        paidCount: { lt: 12 },
        cancelledAt: null,
        enrolmentState: "ACTIVE",
      },
      data: { nextBillingAt: new Date(periodEnd * 1000) },
    });
}
export async function verifySirahPaypal(
  orderId: string,
  providerId: string,
  capture = false,
): Promise<{ state: string; settlementPending?: boolean }> {
  const order = await prisma.sirahOrder.findUniqueOrThrow({
    where: { id: orderId },
  });
  if (order.method !== "PAYPAL") throw new SirahError("Wrong provider.");
  if (order.plan === "ANNUAL") {
    if (order.providerOrderId && providerId !== order.providerOrderId)
      throw new SirahError("PayPal order ownership mismatch.");
    let payment = await paypalRequest(`/v2/checkout/orders/${providerId}`);
    if (payment.status === "APPROVED" && capture) {
      if (order.cancelledAt || order.enrolmentState === "CANCELLED")
        throw new SirahError("This registration was withdrawn before payment. No PayPal capture was initiated.", 409);
      const quote = payment.purchase_units?.[0];
      if (
        payment.purchase_units?.length !== 1 ||
        quote?.custom_id !== order.id ||
        quote.payee?.merchant_id !== process.env.SIRAH_PAYPAL_MERCHANT_ID ||
        quote.amount?.currency_code !== order.currency ||
        decimalToMinor(quote.amount.value, order.currency) !== order.amountMinor
      )
        throw new SirahError(
          "PayPal approved order merchant, amount or currency differs from the registration quote.",
        );
      payment = await paypalRequest(
        `/v2/checkout/orders/${providerId}/capture`,
        "POST",
        {},
        `capture-${order.checkoutToken}`,
      );
    }
    const unit = payment.purchase_units?.[0];
    const settlement = unit?.payments?.captures?.[0];
    if (
      payment.purchase_units?.length !== 1 ||
      unit?.custom_id !== order.id ||
      unit.payee?.merchant_id !== process.env.SIRAH_PAYPAL_MERCHANT_ID
    )
      throw new SirahError("PayPal merchant or order identity mismatch.");
    if (
      payment.status !== "COMPLETED" ||
      !(
        settlement?.status === "COMPLETED" ||
        (order.paymentState === "REFUND_PENDING" &&
          ["REFUNDED", "PARTIALLY_REFUNDED"].includes(settlement?.status))
      )
    )
      // APPROVED = payer authorised, awaiting capture (genuinely in-flight);
      // CREATED/PAYER_ACTION_REQUIRED/VOIDED = not completed by the payer.
      return { state: "PROCESSING", settlementPending: payment.status === "APPROVED" };
    if (
      settlement.amount.currency_code !== order.currency ||
      decimalToMinor(settlement.amount.value, order.currency) !==
        order.amountMinor
    )
      throw new SirahError("PayPal settlement amount or currency mismatch.");
    await confirmSirahPayment({
      orderId,
      eventId: `paypal:capture:${settlement.id}`,
      provider: "PAYPAL",
      amountMinor: order.amountMinor,
      currency: order.currency,
      actor: "provider:paypal",
    });
    return { state: "PAID" };
  }
  if (
    order.providerSubscriptionId &&
    providerId !== order.providerSubscriptionId
  )
    throw new SirahError("PayPal subscription ownership mismatch.");
  const sub = await paypalRequest(`/v1/billing/subscriptions/${providerId}`);
  if (sub.custom_id !== order.id || sub.plan_id !== order.providerPlanId)
    throw new SirahError("PayPal plan or subscription ownership mismatch.");
  const start =
    order.programmeStart || new Date(sub.start_time || order.createdAt);
  const end = order.programmeEnd || addMonthsClamped(start, 12);
  if (!order.programmeStart)
    await prisma.sirahOrder.update({
      where: { id: order.id },
      data: { programmeStart: start, programmeEnd: end },
    });
  const endTime = new Date(Math.min(Date.now(), end.getTime())).toISOString();
  const transactions = await paypalRequest(
    `/v1/billing/subscriptions/${providerId}/transactions?start_time=${encodeURIComponent(start.toISOString())}&end_time=${encodeURIComponent(endTime)}`,
  );
  let paid = false;
  for (const transaction of transactions.transactions || []) {
    if (
      transaction.status !== "COMPLETED" &&
      !(
        order.paymentState === "REFUND_PENDING" &&
        ["REFUNDED", "PARTIALLY_REFUNDED"].includes(transaction.status)
      )
    )
      continue;
    const gross = transaction.amount_with_breakdown?.gross_amount;
    if (
      !gross ||
      gross.currency_code !== order.currency ||
      decimalToMinor(gross.value, order.currency) !== order.amountMinor
    )
      throw new SirahError(
        "PayPal subscription settlement amount or currency mismatch.",
      );
    await confirmSirahPayment({
      orderId,
      eventId: `paypal:sale:${transaction.id}`,
      provider: "PAYPAL",
      amountMinor: order.amountMinor,
      currency: order.currency,
      actor: "provider:paypal",
    });
    paid = true;
  }
  const providerNext = sub.billing_info?.next_billing_time;
  if (paid && providerNext && Number.isFinite(Date.parse(providerNext)))
    await prisma.sirahOrder.updateMany({
      where: {
        id: order.id,
        paidCount: { lt: 12 },
        cancelledAt: null,
        enrolmentState: "ACTIVE",
      },
      data: { nextBillingAt: new Date(providerNext) },
    });
  return {
    state: paid ? "PAID" : "PROCESSING",
    // Approved/active subscription will charge (in-flight); approval-pending is
    // not yet completed by the payer.
    settlementPending: !paid && ["APPROVED", "ACTIVE"].includes(sub.status),
  };
}
export async function markSirahProviderFailure(
  order: SirahOrder,
  eventId: string,
) {
  await serializable(async (tx) => {
    if (await tx.sirahPaymentEvent.findUnique({ where: { id: eventId } }))
      return;
    const current = await tx.sirahOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    if (
      !!current.cancelledAt ||
      ["REFUNDED"].includes(current.paymentState) ||
      ["CANCELLED", "COMPLETED"].includes(current.enrolmentState)
    )
      return;
    await tx.sirahPaymentEvent.create({
      data: {
        id: eventId,
        orderId: order.id,
        provider: order.method!,
        amountMinor: 0,
        currency: order.currency,
        kind: "FAILED",
      },
    });
    const terms = current.terms as import("@/lib/sirah/config").SirahTerms | null;
    const now = new Date();
    const due = current.nextBillingAt || now;
    // Cohort cycle (management decision): a failed renewal keeps access
    // through the grace day of the due month, then pauses until payment.
    // Legacy orders keep their accepted terms (KEEP, or PAUSE after N days).
    const cycleGrace = cycleGraceEnd(current, due);
    const pause = cycleGrace ? true : terms?.failedPaymentAccess === "PAUSE";
    const days = cycleGrace ? 1 : terms?.failedPaymentGraceDays || 0;
    const graceEnd = current.paymentState === "FAILED" && current.accessEndsAt
      ? current.accessEndsAt
      : new Date(Math.min((cycleGrace ?? new Date(due.getTime() + days * 86400000)).getTime(), current.programmeEnd?.getTime() ?? Infinity));
    const allowGrace = pause && days > 0 &&
      current.paidCount > 0 && !current.cancelledAt && graceEnd > now;
    await tx.sirahOrder.update({
      where: { id: order.id },
      data: {
        paymentState: "FAILED",
        ...(pause
          ? { enrolmentState: allowGrace ? "ACTIVE" : "PENDING",
              ...(days > 0 && !current.cancelledAt ? { accessEndsAt: graceEnd } : {}) }
          : {}),
        revision: { increment: 1 },
      },
    });
    await queueSirahNotice(tx, order.id, "FAILED", eventId);
  });
  await dispatchSirahNotifications(order.id).catch(() => {});
}

const RESET_UNSAFE_MESSAGE =
  "This checkout cannot be safely reset. Check its verified payment status or contact support.";
const RESET_SETTLED_MESSAGE =
  "The payment has settled; its agreed amount is preserved.";
const RESET_MAY_SETTLE_MESSAGE =
  "The payment may still settle. It has not been replaced or repriced.";
const RESET_ADMIN_LINK_OPEN_MESSAGE =
  "This payment link was issued by the TGA team and is still open. It has not been closed or repriced.";

/** Confirm an abandoned Stripe hosted checkout is unsettled, expiring an open
 * session so it cannot be paid later. Returns the abandoned session reference.
 * An admin-issued link is long-lived on purpose: its open session is only
 * expired when the admin explicitly regenerates it (`expireOpen`), never by the
 * 20-minute maintenance sweep or a student reset. */
async function resetUnsettledSirahStripe(
  order: SirahOrder,
  stripe: Stripe,
  expireOpen: boolean,
): Promise<string> {
  if (!order.providerOrderId) throw new SirahError(RESET_UNSAFE_MESSAGE, 409);
  await verifyStripeMerchant(stripe);
  let session = await stripe.checkout.sessions.retrieve(order.providerOrderId);
  if (
    session.metadata?.sirahOrderId !== order.id ||
    session.metadata?.checkoutToken !== order.checkoutToken
  )
    throw new SirahError("Checkout ownership mismatch.");
  if (session.payment_status === "paid") {
    await verifySirahStripeSession(order.id, session.id, stripe);
    throw new SirahError(RESET_SETTLED_MESSAGE, 409);
  }
  if (session.status === "open") {
    if (!expireOpen) throw new SirahError(RESET_ADMIN_LINK_OPEN_MESSAGE, 409);
    session = await stripe.checkout.sessions.expire(session.id);
  }
  if (
    session.status !== "expired" ||
    session.subscription ||
    session.payment_status !== "unpaid"
  )
    throw new SirahError(RESET_MAY_SETTLE_MESSAGE, 409);
  return session.id;
}

/** Confirm an abandoned PayPal checkout is genuinely unsettled before it is
 * cleared, trusting only PayPal's own order/subscription status (never the
 * browser). Mirrors the Stripe path: if the attempt may still complete it is
 * settled-and-refused so a paid student is never reset; only an unapproved,
 * uncaptured, never-activated attempt returns its reference for clearing. */
async function resetUnsettledSirahPaypal(order: SirahOrder): Promise<string> {
  const refuse = async (settle: () => Promise<{ state: string } | null>) => {
    const settled = await settle().catch(() => null);
    throw new SirahError(
      settled?.state === "PAID" ? RESET_SETTLED_MESSAGE : RESET_MAY_SETTLE_MESSAGE,
      409,
    );
  };
  if (order.plan === "ANNUAL") {
    const ref = order.providerOrderId;
    if (!ref) throw new SirahError(RESET_UNSAFE_MESSAGE, 409);
    const payment = await paypalRequest(`/v2/checkout/orders/${ref}`);
    const unit = payment.purchase_units?.[0];
    if (
      payment.purchase_units?.length !== 1 ||
      unit?.custom_id !== order.id ||
      unit.payee?.merchant_id !== process.env.SIRAH_PAYPAL_MERCHANT_ID
    )
      throw new SirahError("Checkout ownership mismatch.");
    // APPROVED/COMPLETED may already be (or still be) captured. Only an order
    // the payer never approved is safe to clear.
    if (
      !["CREATED", "SAVED", "PAYER_ACTION_REQUIRED", "VOIDED"].includes(
        payment.status,
      )
    )
      await refuse(() => verifySirahPaypal(order.id, ref, true));
    return ref;
  }
  const ref = order.providerSubscriptionId;
  if (!ref) throw new SirahError(RESET_UNSAFE_MESSAGE, 409);
  let sub = await paypalRequest(`/v1/billing/subscriptions/${ref}`);
  if (sub.custom_id !== order.id || sub.plan_id !== order.providerPlanId)
    throw new SirahError("Checkout ownership mismatch.");
  // ACTIVE/APPROVED/SUSPENDED mean the payer approved and it may charge. Only a
  // still-pending (or provider-terminal cancelled/expired) subscription is safe.
  if (["ACTIVE", "APPROVED", "SUSPENDED"].includes(sub.status))
    await refuse(() => verifySirahPaypal(order.id, ref));
  if (!["APPROVAL_PENDING", "CANCELLED", "EXPIRED"].includes(sub.status))
    throw new SirahError(RESET_MAY_SETTLE_MESSAGE, 409);
  // Best-effort: stop a still-pending subscription activating later. PayPal may
  // reject cancel before approval, so ignore failure, then re-check. Once the
  // reference is cleared a late activation webhook is a no-op (the order has no
  // matching providerSubscriptionId), so no silent charge-without-enrolment.
  if (sub.status === "APPROVAL_PENDING")
    await paypalRequest(
      `/v1/billing/subscriptions/${ref}/cancel`,
      "POST",
      { reason: "Student reset an abandoned checkout before approval." },
      `reset-${order.checkoutToken}`,
    ).catch(() => {});
  sub = await paypalRequest(`/v1/billing/subscriptions/${ref}`);
  if (sub.custom_id !== order.id)
    throw new SirahError("Checkout ownership mismatch.");
  if (["ACTIVE", "APPROVED", "SUSPENDED"].includes(sub.status))
    await refuse(() => verifySirahPaypal(order.id, ref));
  return ref;
}

export const GATEWAY_SUCCEEDED_MESSAGE =
  "The online payment for this registration has succeeded with the payment provider, so it cannot also be completed manually. Nothing manual was recorded. Check the provider dashboard: if the student also paid by bank transfer or JazzCash, refund one of the two payments instead.";
const GATEWAY_MAY_SETTLE_MESSAGE =
  "The online payment for this registration may still complete with the payment provider, so it cannot be completed manually yet. Nothing was recorded. Check the provider dashboard (cancel or refund it there if needed), then retry.";

/** Before staff record a manual payment against an order whose student chose
 * Stripe or PayPal: prove with the provider itself (never the browser or our
 * own status) that the online attempt did not and cannot now collect money,
 * closing it where the provider allows. Reuses the abandoned-checkout reset
 * checks. A provider payment that did succeed is verified into the order (so
 * the real money is recorded) and manual completion is refused. Returns the
 * provider reference that was confirmed unsettled, or null when the student
 * never opened a checkout. Writes nothing to the order itself. */
export async function confirmSirahGatewayUnsettled(
  order: SirahOrder,
  stripe?: Stripe,
): Promise<string | null> {
  if (order.method !== "STRIPE" && order.method !== "PAYPAL")
    throw new SirahError("This registration is not an online checkout.");
  if (!order.providerOrderId && !order.providerSubscriptionId) {
    // No checkout was ever opened, so the provider has nothing to collect.
    if (order.paymentState === "PROCESSING")
      throw new SirahError(GATEWAY_MAY_SETTLE_MESSAGE, 409);
    return null;
  }
  const settledOrMaySettle = (error: unknown): never => {
    if (error instanceof SirahError && error.message === RESET_SETTLED_MESSAGE)
      throw new SirahError(GATEWAY_SUCCEEDED_MESSAGE, 409);
    if (
      error instanceof SirahError &&
      [RESET_MAY_SETTLE_MESSAGE, RESET_UNSAFE_MESSAGE].includes(error.message)
    )
      throw new SirahError(GATEWAY_MAY_SETTLE_MESSAGE, 409);
    throw error;
  };
  if (order.method === "STRIPE")
    // Staff are completing this order, so an open session (even an admin
    // custom link) is expired now and can never be paid afterwards.
    return resetUnsettledSirahStripe(order, stripe || stripeClient(), true).catch(
      settledOrMaySettle,
    );
  const ref = await resetUnsettledSirahPaypal(order).catch(settledOrMaySettle);
  if (order.plan !== "ANNUAL") {
    // A PayPal subscription still awaiting approval could activate and charge
    // later. Only a provider-terminal subscription is safe to complete manually.
    const sub = await paypalRequest(`/v1/billing/subscriptions/${ref}`);
    if (sub.custom_id !== order.id)
      throw new SirahError("Checkout ownership mismatch.");
    if (!["CANCELLED", "EXPIRED"].includes(sub.status))
      throw new SirahError(GATEWAY_MAY_SETTLE_MESSAGE, 409);
  }
  return ref;
}

/** Expire only an unsettled hosted checkout before allowing a new quote.
 * Completed or asynchronous payments stay locked until verified/reconciled.
 * Supports both Stripe and PayPal; nothing from the browser is trusted. */
export async function resetUnsettledSirahCheckout(
  orderId: string,
  userId: string,
  options: {
    /** Only an admin regenerating its own custom link may close an open one. */
    expireOpenAdminLink?: boolean;
    actor?: string;
    stripe?: Stripe;
  } = {},
) {
  const order = await ownedSirahOrder(orderId, userId);
  if (
    order.paidCount ||
    !["PROCESSING", "FAILED"].includes(order.paymentState) ||
    !["STRIPE", "PAYPAL"].includes(order.method || "") ||
    !(order.providerOrderId || order.providerSubscriptionId)
  )
    throw new SirahError(RESET_UNSAFE_MESSAGE, 409);
  const adminCustom = isAdminCustomOrder(order);
  // The provider reference confirmed unsettled server-side, kept for the audit.
  const clearedRef =
    order.method === "STRIPE"
      ? await resetUnsettledSirahStripe(
          order,
          options.stripe || stripeClient(),
          !adminCustom || options.expireOpenAdminLink === true,
        )
      : await resetUnsettledSirahPaypal(order);
  const quote = await import("@/lib/sirah/catalog").then(({ priceFor }) =>
    priceFor(
      order.countryCode,
      order.plan as SirahPlan,
      order.countryCode === "PK" ? "BANK_TRANSFER" : null,
    ),
  );
  await prisma.$transaction(async (tx) => {
    const result = await tx.sirahOrder.updateMany({
      where: {
        id: order.id,
        userId,
        revision: order.revision,
        paidCount: 0,
        paymentState: { in: ["PROCESSING", "FAILED"] },
      },
      // Self-registered orders return to the catalog quote; an admin custom
      // order keeps its agreed amount and method (see unsettledCheckoutResetData).
      data: unsettledCheckoutResetData(order, quote),
    });
    if (!result.count)
      throw new SirahError(
        "Payment status changed. Reload before continuing.",
        409,
      );
    await auditSirah(
      tx,
      order.id,
      options.actor || `student:${userId}`,
      "UNSETTLED_CHECKOUT_EXPIRED",
      {
        provider: order.method,
        reference: clearedRef,
        ...(adminCustom
          ? { adminCustomLink: true, amountMinorKept: order.amountMinor }
          : {}),
      },
    );
  });
}

/** Resume only the same approved voluntary subscription; activation is not settlement. */
export async function resumeSirahPaypalRenewals(
  orderId: string,
  userId: string,
  revision: number,
  acceptedTermsVersion: string,
) {
  const order = await ownedSirahOrder(orderId, userId);
  const terms = order.terms as import("@/lib/sirah/config").SirahTerms | null;
  if (
    order.revision !== revision ||
    order.plan !== "MONTHLY" ||
    order.method !== "PAYPAL" ||
    !order.providerSubscriptionId ||
    order.cancelledAt ||
    order.paidCount >= 12 ||
    order.paymentState !== "FAILED" ||
    ["CANCELLED", "COMPLETED"].includes(order.enrolmentState) ||
    (order.programmeEnd && order.programmeEnd <= new Date())
  )
    throw new SirahError(
      "Only the unchanged failed subscription can resume future renewals.",
      409,
    );
  if (
    !methodAvailable("PAYPAL", order.countryCode, order.currency, "MONTHLY", {
      id: order.id,
      amountMinor: order.amountMinor,
    }) ||
    terms?.version !== acceptedTermsVersion ||
    termsFor("MONTHLY", order.countryCode)?.version !== acceptedTermsVersion
  )
    throw new SirahError(
      "Review the currently approved renewal terms before resuming.",
      409,
    );
  const path = `/v1/billing/subscriptions/${order.providerSubscriptionId}`;
  const owns = (sub: { custom_id?: string; plan_id?: string }) =>
    sub.custom_id === order.id && sub.plan_id === order.providerPlanId;
  const current = await paypalRequest(path);
  if (!owns(current)) throw new SirahError("Subscription ownership mismatch.");
  const issue = paypalPlanIssue(
    await paypalRequest(`/v1/billing/plans/${order.providerPlanId}`),
    {
      productId: process.env.SIRAH_PAYPAL_PRODUCT_ID || "",
      currency: order.currency,
      amountMinor: order.amountMinor,
    },
  );
  if (issue) throw new SirahError(issue, 409);
  if (current.status === "SUSPENDED")
    await paypalRequest(
      `${path}/activate`,
      "POST",
      { reason: "Student requested future voluntary renewals" },
      `resume-${order.id}-${revision}`,
    );
  else if (current.status !== "ACTIVE")
    throw new SirahError(
      "A cancelled or expired subscription cannot be resumed.",
      409,
    );
  const verified = await paypalRequest(path);
  if (!owns(verified) || verified.status !== "ACTIVE")
    throw new SirahError("PayPal has not confirmed resumed renewals.", 409);
  await prisma.$transaction((tx) =>
    auditSirah(tx, order.id, `student:${userId}`, "RENEWALS_RESUMED", {
      subscriptionId: order.providerSubscriptionId,
      acceptedTermsVersion,
      settlementConfirmed: false,
    }),
  );
  return {
    message:
      "Existing future renewals resumed. Payment remains pending and access changes only after verified settlement.",
  };
}
