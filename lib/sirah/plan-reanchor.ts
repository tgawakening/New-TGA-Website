import { afterCyclePayment, billingMonthWindowOf, CYCLE_PAYMENTS, orderCycle, startCycle, type BillingCycle, type CycleFields } from "./billing-cycle";
import { pakistanCalendarDate } from "./cohort-dates";
import { monthNumber } from "./finance";
import { paymentPlanPeriods, type PlanTerms, type StoredPeriod } from "./payment-plan";
import { monthlyDueDate } from "./payment-plan-dates";

/* Moving a monthly plan, and its order, from the student's sign-up day to the
 * cohort billing day (scripts/sirah-reanchor-plans.ts). Pure: works out the
 * new dates only. */

export const PLAN_REANCHORED_ACTION = "PAYMENT_PLAN_REANCHORED";

export type PlanDates = { billingDay: number; firstDueAt: Date; changeAt: Date | null; periods: { id: string; dueAt: Date }[] };

/** The cohort day in the same month. Plan dates are UTC calendar dates. */
const cohortDay = (date: Date, cycle: BillingCycle) => monthlyDueDate(date.getUTCFullYear(), date.getUTCMonth(), cycle.billingDay);

/**
 * The plan's dates on the cohort day, each in the month it already has. A
 * scheduled change of amount compares its date with each period's due date, so
 * it moves to the first month it applied to; otherwise that month would go back
 * to the old amount. Refused (`reason`) if any month's amount, arrears or
 * payments would differ, now or in the next two years.
 */
export function reanchorPlan(plan: PlanTerms & { periods: StoredPeriod[] }, cycle: BillingCycle, now: Date): { ok: true; after: PlanDates } | { ok: false; reason: string } {
  const wrong = plan.periods.find((period) => period.dueAt.toISOString().slice(0, 7) !== period.periodMonth);
  if (wrong) return { ok: false, reason: `period ${wrong.periodMonth} is stored with a due date in another month` };
  let changeAt = plan.changeAt;
  if (changeAt) {
    const year = changeAt.getUTCFullYear(), month = changeAt.getUTCMonth();
    changeAt = monthlyDueDate(year, monthlyDueDate(year, month, plan.billingDay) >= changeAt ? month : month + 1, cycle.billingDay);
  }
  const after: PlanDates = {
    billingDay: cycle.billingDay,
    firstDueAt: cohortDay(plan.firstDueAt, cycle),
    changeAt,
    periods: plan.periods.map((period) => ({ id: period.id, dueAt: cohortDay(period.dueAt, cycle) })),
  };
  const horizon = new Date(Math.max(now.getTime(), plan.firstDueAt.getTime()) + 730 * 86_400_000);
  const money = (value: PlanTerms & { periods: StoredPeriod[] }) => JSON.stringify(
    paymentPlanPeriods(value, value.periods, horizon, cycle).map((period) => [period.id, period.periodMonth, period.amountMinor, period.arrearsPartMinor, period.paidMinor]));
  if (money(plan) !== money(withPlanDates(plan, after))) return { ok: false, reason: "a month's amount would change" };
  return { ok: true, after };
}

/** The plan as it would read with the new dates. Everything else is untouched. */
export function withPlanDates<T extends PlanTerms & { periods?: StoredPeriod[] }>(plan: T, after: PlanDates): T {
  const due = new Map(after.periods.map((period) => [period.id, period.dueAt]));
  return {
    ...plan, billingDay: after.billingDay, firstDueAt: after.firstDueAt, changeAt: after.changeAt,
    ...(plan.periods ? { periods: plan.periods.map((period) => ({ ...period, dueAt: due.get(period.id) ?? period.dueAt })) } : {}),
  };
}

export type OrderDates = { cycleBillingDay: number; cycleGraceDay: number; cycleFirstDueAt: Date; programmeEnd: Date; nextBillingAt: Date | null; accessEndsAt: Date };
export type ReanchorOrder = CycleFields & { plan: string; paidCount: number; providerSubscriptionId: string | null; programmeStart: Date | null };

/** Whether an order opens the course by dates of its own, off the cohort
 * cycle. Not one already on it, one a provider charges, or one with nothing
 * counted on it (its plan alone gives access). */
export const orderOffCycle = (order: ReanchorOrder) =>
  order.plan === "MONTHLY" && order.paidCount > 0 && !order.providerSubscriptionId && !orderCycle(order);

/**
 * The order's dates on the cohort cycle, or null when they stay as they are.
 * The cycle starts in the first month paid for: the plan's first month, or the
 * month of the first payment if that is earlier. Payments on the plan do not
 * raise paidCount, so the order is paid to whichever is later: the months it
 * counts itself, or the last month paid on the plan. `plan` has its new dates.
 */
export function orderCohortDates(order: ReanchorOrder, plan: PlanTerms & { periods: StoredPeriod[] }, firstPaidAt: Date | null, cycle: BillingCycle, now: Date): OrderDates | null {
  if (!orderOffCycle(order)) return null;
  const paidAt = firstPaidAt ?? order.programmeStart;
  const planMonth = plan.firstDueAt.toISOString().slice(0, 7), paidMonth = paidAt ? pakistanCalendarDate(paidAt).slice(0, 7) : planMonth;
  const firstMonth = paidMonth < planMonth ? paidMonth : planMonth;
  const lastOnPlan = paymentPlanPeriods(plan, plan.periods, now, cycle).filter((period) => period.status === "PAID" && period.paidMinor > 0).at(-1);
  const months = Math.max(order.paidCount, lastOnPlan ? monthNumber(lastOnPlan.periodMonth) - monthNumber(firstMonth) + 1 : 0);
  const fields = startCycle(billingMonthWindowOf(firstMonth, cycle).start, cycle);
  const paid = afterCyclePayment(fields, Math.min(months, CYCLE_PAYMENTS))!;
  return { ...fields, nextBillingAt: paid.nextBillingAt, accessEndsAt: paid.graceEnd };
}
