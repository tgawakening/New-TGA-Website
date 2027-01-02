/* "Send payment link (WhatsApp)": the click-to-chat link staff open for one
 * student, and the message in it. Pure and client-safe; the database side is
 * services/sirah-payment-link.service.ts. */
import { sirahIsFullScholarship } from "./fee-status";
import { sirahHasLeft, sirahLeftWhere, type SirahLeftOrder } from "./left-students";
import { FULL_SCHOLARSHIP_ORDERS } from "./scholarship-application";

export const DEFAULT_PAYMENT_LINK_MESSAGE =
  "Assalamu alaikum wa rahmatullahi wa barakatuh {name}, here is your payment link for the {month} fee: {link}. Please pay into the bank account shown, then upload your receipt on your dashboard — it is approved within 24 hours, no need to send it on WhatsApp. JazakAllah khair.";

/** For students on card or PayPal: a bank transfer as well as their automatic
 * charge would pay the month twice. */
export const DEFAULT_CARD_PAYMENT_LINK_MESSAGE =
  "Assalamu alaikum wa rahmatullahi wa barakatuh {name}, here is your payment link for the {month} fee: {link}. Your fee is paid online, so please complete it from that page; there is no need to make a bank transfer or send a receipt. JazakAllah khair.";

export const PAYMENT_LINK_MESSAGE_MAX = 1000;
export type PaymentLinkMessages = { message: string; cardMessage: string };
export class PaymentLinkMessageError extends Error {}

export function parsePaymentLinkMessage(value: unknown, label: string) {
  const text = typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) throw new PaymentLinkMessageError(`Enter the ${label}.`);
  if (text.length > PAYMENT_LINK_MESSAGE_MAX) throw new PaymentLinkMessageError(`The ${label} is too long.`);
  if (!text.includes("{link}")) throw new PaymentLinkMessageError(`The ${label} must contain {link}, or the student receives no payment link.`);
  const unknown = text.match(/\{[^{}]*\}/g)?.find((found) => !["{name}", "{month}", "{link}"].includes(found));
  if (unknown) throw new PaymentLinkMessageError(`The ${label} contains ${unknown}. Only {name}, {month} and {link} are filled in.`);
  return text;
}

/** One pass, so a name that happens to contain a placeholder stays as typed. */
export function fillPaymentLinkMessage(template: string, values: { name: string; month: string; link: string }) {
  return template.replace(/\{(name|month|link)\}/g, (_, key: "name" | "month" | "link") => values[key]);
}

/** The digits wa.me needs, from an international number; null if it is not one. */
export function whatsappDigits(phoneE164: string) {
  const match = /^\+([1-9]\d{7,14})$/.exec(phoneE164.replace(/[\s()-]/g, ""));
  return match ? match[1] : null;
}

export const isCardPayer = (method: string | null) => method === "STRIPE" || method === "PAYPAL";

/** The student's own stable payment address (app/seerah/pay/[orderId]). It is
 * not a secret: the page asks them to sign in, and opens only for the owner. */
export const paymentPagePath = (orderId: string) => `/seerah/pay/${encodeURIComponent(orderId)}`;

type LinkOrder = SirahLeftOrder & {
  id: string;
  phoneE164: string;
  archivedAt: Date | string | null;
  pricingVersion: string;
  amountMinor: number;
};

/** A full scholarship, a student who has left and an archived record are never
 * asked to pay. The "not sent yet" filter leaves the same students out. */
export function paymentLinkApplies(order: LinkOrder, now: Date | string) {
  return !order.archivedAt && !sirahIsFullScholarship(order) && !sirahHasLeft(order, now);
}

/** The list filter. Sent means sent for the current fee month, so every month
 * starts again with nobody contacted. */
export function paymentLinkWhere(filter: "SENT" | "NOT_SENT", monthStart: Date, now: Date) {
  if (filter === "SENT") return { paymentLinkSentAt: { gte: monthStart } };
  return {
    AND: [
      { OR: [{ paymentLinkSentAt: null }, { paymentLinkSentAt: { lt: monthStart } }] },
      { NOT: FULL_SCHOLARSHIP_ORDERS },
      { NOT: sirahLeftWhere(now) },
    ],
  };
}

export const paymentLinkSentThisMonth = (sentAt: Date | string | null, monthStart: Date | string) =>
  !!sentAt && new Date(sentAt).getTime() >= new Date(monthStart).getTime();

/** The wa.me address for one student (WhatsApp Web on a computer, the app on a
 * phone), a null href when their number cannot be used, or null when they are
 * not asked to pay. */
export function paymentLinkAction(
  order: LinkOrder & { user: { fullName: string } },
  context: { messages: PaymentLinkMessages; month: string; appUrl: string; now: Date },
): { href: string | null } | null {
  if (!paymentLinkApplies(order, context.now)) return null;
  const digits = whatsappDigits(order.phoneE164);
  if (!digits) return { href: null };
  const text = fillPaymentLinkMessage(isCardPayer(order.method) ? context.messages.cardMessage : context.messages.message, {
    name: order.user.fullName.trim(),
    month: context.month,
    link: `${context.appUrl.replace(/\/$/, "")}${paymentPagePath(order.id)}`,
  });
  return { href: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` };
}

/** The message inside a paymentLinkAction address, for "Copy message": read back
 * from the link itself, so what is copied is always exactly what is sent. */
export const paymentLinkText = (href: string) => new URL(href).searchParams.get("text") ?? "";
