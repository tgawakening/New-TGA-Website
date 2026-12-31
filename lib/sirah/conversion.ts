import { sirahIsFullScholarship } from "./fee-status";

/** Moving a student between paying and a full scholarship. Pure and
 * client-safe; services/sirah-conversion.service.ts does the work. */
type ConversionOrder = {
  pricingVersion: string;
  amountMinor: number;
  method: string | null;
  nextBillingAt: Date | string | null;
  hasDiscount: boolean;
  hasSubscription: boolean;
  hasMonthlyPlan: boolean;
  enrolmentState: string;
  cancelledAt: Date | string | null;
  archivedAt?: Date | string | null;
  excludedAt?: Date | string | null;
};

/** Details of an earlier paying plan still on the record. */
export function conversionLeftovers(order: Pick<ConversionOrder, "method" | "nextBillingAt" | "hasDiscount" | "hasSubscription" | "hasMonthlyPlan">) {
  return Boolean(order.method || order.nextBillingAt || order.hasDiscount || order.hasSubscription || order.hasMonthlyPlan);
}

/** What staff may do: give a paying student a full scholarship, move a free
 * place to paying, or tidy or reopen a free place. The service checks again. */
export function conversionChoices(order: ConversionOrder) {
  const none = { scholarship: null, paying: false };
  if (order.archivedAt || order.excludedAt || order.enrolmentState === "COMPLETED") return none;
  const stopped = Boolean(order.cancelledAt) || order.enrolmentState === "CANCELLED";
  if (!sirahIsFullScholarship(order)) return { scholarship: stopped ? "REOPEN" as const : "CONVERT" as const, paying: false };
  return { scholarship: stopped ? "REOPEN" as const : conversionLeftovers(order) ? "TIDY" as const : null, paying: !stopped };
}
