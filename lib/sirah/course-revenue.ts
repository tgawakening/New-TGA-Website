import { SIRAH_SLUG, SIRAH_TITLE } from "./catalog";
import type { BillingCycle } from "./billing-cycle";
import { paymentPlanPeriods, type PlanTerms, type StoredPeriod } from "./payment-plan";
import { monthlyDueDate } from "./payment-plan-dates";

export type CourseIdentity = { id: string; slug: string; title: string };

/** The historical and new Seerah workflows share one Course row. */
export function revenueProgram(course: CourseIdentity, source: "legacy" | "sirah") {
  if (course.slug === SIRAH_SLUG) return source === "legacy"
    ? { id: `${course.id}:legacy`, title: "Prophetic Seerah and Planning (legacy)" }
    : { id: `${course.id}:sirah`, title: SIRAH_TITLE };
  return { id: course.id, title: course.title };
}

export type MoneyGroup = { currency: string; amountMinor: number };
export type MethodGroup = MoneyGroup & { method: string };

export function addMoney(map: Map<string, number>, currency: string, amount: number) {
  if (!Number.isSafeInteger(amount)) throw new Error("Invalid payment amount.");
  const total = (map.get(currency) ?? 0) + amount;
  if (!Number.isSafeInteger(total)) throw new Error("Payment total exceeds supported precision.");
  map.set(currency, total);
}

export function moneyGroups(map: Map<string, number>): MoneyGroup[] {
  return [...map].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amountMinor]) => ({ currency, amountMinor }));
}

/** Outstanding periods and the next future instalment, however far away it is. */
export function planNextDueTotals(plan: PlanTerms, saved: StoredPeriod[], now: Date, cycle?: BillingCycle) {
  const local = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  const today = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  const nextMonth = monthlyDueDate(today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate());
  const end = plan.firstDueAt > nextMonth ? plan.firstDueAt : nextMonth;
  const periods = paymentPlanPeriods(plan, saved, new Date(end.getTime() + 12 * 60 * 60 * 1000), cycle);
  let dueMinor = 0, upcomingMinor = 0;
  for (const period of periods) {
    const remaining = Math.max(0, period.amountMinor - period.paidMinor);
    if (period.dueAt <= today) dueMinor += remaining;
    else { upcomingMinor = remaining; break; }
  }
  return { dueMinor, upcomingMinor };
}

/* ---------- One Sīrah order's received money ---------- */

export type RevenueEvent = { id: string; provider: string; amountMinor: number; currency: string; createdAt: Date; kind?: string };
export type RevenueLedger = { id: string; method: string; amountMinor: number; currency: string; receivedAt: Date };
const ledgerMethod = (value: string) => (value === "BANK" ? "BANK_TRANSFER" : value);
const REVENUE_DAY = 24 * 60 * 60 * 1000;

/** Conservative comparison: candidates are reviewed separately, never silently doubled. */
export function revenueEntriesMatch(entry: RevenueLedger, event: RevenueEvent) {
  return entry.currency === event.currency && entry.amountMinor === event.amountMinor && ledgerMethod(entry.method) === ledgerMethod(event.provider) && Math.abs(entry.receivedAt.getTime() - event.createdAt.getTime()) < 2 * REVENUE_DAY;
}

/** Id of the event that counts one ledger row on its order. It names the row,
 * so the two are known to be one payment. */
export const ledgerCatchUpEventId = (ledgerPaymentId: string) => `admin-paid:ledger:${ledgerPaymentId}`;

/** What one order contributes to course revenue: each received payment event
 * once, ledger rows only when they are not a known duplicate of an event,
 * and ledger rows that may or may not be the same money as an event kept
 * apart as `ambiguous` for staff review. A row and the event that names it are
 * one payment, whatever else was paid around the same day. Refunds are handled
 * by the caller. */
export function sirahOrderReceivedMoney(events: RevenueEvent[], ledgerPayments: RevenueLedger[]) {
  const receivedEvents = events.filter((event) => event.kind !== "REFUND");
  const received: { currency: string; provider: string; amountMinor: number; at: Date }[] = [];
  const ambiguous: RevenueLedger[] = [];
  const named = new Map<RevenueEvent, RevenueLedger>();
  for (const entry of ledgerPayments) {
    const event = receivedEvents.find((item) => item.id === ledgerCatchUpEventId(entry.id));
    if (event && revenueEntriesMatch(entry, event)) named.set(event, entry);
  }
  const namedRows = new Set(named.values());
  // Only what no link settles is compared by amount, method and date.
  const openEvents = receivedEvents.filter((event) => !named.has(event));
  const openRows = ledgerPayments.filter((entry) => !namedRows.has(entry));
  for (const event of receivedEvents) {
    const row = named.get(event);
    const matches = openRows.filter((entry) => revenueEntriesMatch(entry, event));
    const at = row ? row.receivedAt : event.id.startsWith("admin-paid:") && matches.length === 1 && openEvents.filter((other) => revenueEntriesMatch(matches[0], other)).length === 1 ? matches[0].receivedAt : event.createdAt;
    received.push({ currency: event.currency, provider: event.provider, amountMinor: event.amountMinor, at });
  }
  for (const entry of openRows) {
    const matches = openEvents.filter((event) => revenueEntriesMatch(entry, event));
    // Staff-created paid registrations write both records atomically; a
    // unique match is a known duplicate, not additional revenue.
    if (matches.length === 1 && matches[0].id.startsWith("admin-paid:") && openRows.filter((other) => revenueEntriesMatch(other, matches[0])).length === 1) continue;
    // The legacy ledger has no link proving whether other entries on this
    // order are the same money as an event. Keep them visible for review.
    if (receivedEvents.length) { ambiguous.push(entry); continue; }
    received.push({ currency: entry.currency, provider: entry.method, amountMinor: entry.amountMinor, at: entry.receivedAt });
  }
  return { received, ambiguous };
}
