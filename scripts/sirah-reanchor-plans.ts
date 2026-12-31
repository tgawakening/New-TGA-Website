/**
 * Moves monthly payment plans that follow the student's sign-up day (30, 29,
 * 27 …) to the cohort billing day, each date staying in its own month. An order
 * with no cohort cycle, or whose cycle or access runs late, is put right too,
 * paid to the last month on the plan: its own dates would otherwise keep the
 * course open whatever the plan says. A plan already on the cohort day is
 * included when its order has no cycle.
 *
 *   Dry run (default):  npm run sirah:reanchor-plans
 *   Write:              npm run sirah:reanchor-plans -- --apply
 *
 * DRY_RUN=1 forces a dry run. The dry run writes nothing and shows each
 * student's email, course access and Overview standing before and after, both
 * from the site's own rules. Expected: PAID stays PAID; PAY_LATER stays
 * PAY_LATER; DUE or PENDING ends as PENDING. Archived and excluded records are
 * skipped. If any student ends otherwise, nothing is written for anyone.
 *
 * Only plan, period and order dates change. Each plan gets a PAYMENT_PLAN_REANCHORED
 * audit row holding its old dates. No email is sent: the "payment due" notice
 * for a corrected date that has already passed is suppressed. Prints emails: run it inside the production
 * service console, and do not paste the output in public.
 */
import "server-only";
import { prisma } from "../lib/prisma";
import { pakistanCalendarDate } from "../lib/sirah/cohort-dates";
import { applyPlanReanchor, reviewPlanReanchor, type PlanState } from "../services/sirah-plan-reanchor.service";

const args = process.argv.slice(2);
for (const arg of args) if (arg !== "--apply") throw Error(`Unknown option ${arg}`);
const apply = args.includes("--apply") && !["1", "true"].includes((process.env.DRY_RUN ?? "").toLowerCase());

const day = (date: Date) => date.toISOString().slice(0, 10);
const local = (date: Date | null) => (date ? pakistanCalendarDate(date) : "none");
const lastDay = (date: Date | null) => (date ? local(new Date(date.getTime() - 1)) : "no limit");
const show = (state: PlanState | null) => (state ? `${state.standing} (access ${state.access ? "open" : "closed"})` : "not worked out");

async function main() {
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");
  const now = new Date();
  const { cycle, month, rows, onCohortDayWithOldDates, inPlaceButLate } = await reviewPlanReanchor(now);
  console.log(`${apply ? "APPLY" : "DRY RUN: nothing is written"}. ${now.toISOString()}, ${month.monthName} billing month. Cohort day ${cycle.billingDay}, grace day ${cycle.graceDay}.`);
  console.log(`Plans to move, or in place with an order that has no cohort cycle: ${rows.length}\n`);
  for (const { plan, order, change, orderChange, before, after, problem } of rows) {
    console.log(`${order.user.email}  ${order.reference}  ${order.method ?? "no method"}, ${order.enrolmentState}/${order.paymentState}, paid count ${order.paidCount}`);
    if (change) {
      console.log(`  billing day ${plan.billingDay} -> ${change.billingDay}, first due ${day(plan.firstDueAt)} -> ${day(change.firstDueAt)}${plan.changeAt && change.changeAt ? `, amount change ${day(plan.changeAt)} -> ${day(change.changeAt)}` : ""}`);
      console.log(`  periods: ${plan.periods.map((period) => `${period.periodMonth} due ${day(period.dueAt)} -> ${day(change.periods.find((item) => item.id === period.id)!.dueAt)}${period.payments.length ? " (has payment)" : ""}`).join(", ") || "none saved"}`);
    }
    console.log(`  order: ${order.cycleFirstDueAt ? `cohort cycle, first due ${local(order.cycleFirstDueAt)}` : "no cohort cycle"}, own access to ${lastDay(order.accessEndsAt)}${order.providerSubscriptionId ? ", provider subscription" : ""}${orderChange ? "" : "; not changed"}`);
    if (orderChange) console.log(`  order ${order.cycleFirstDueAt ? "corrected on" : "joins"} the cohort cycle: first due ${local(order.cycleFirstDueAt)} -> ${local(orderChange.cycleFirstDueAt)}, next billing ${local(order.nextBillingAt)} -> ${local(orderChange.nextBillingAt)}, own access to ${lastDay(order.accessEndsAt)} -> ${lastDay(orderChange.accessEndsAt)}, programme end ${local(order.programmeEnd)} -> ${local(orderChange.programmeEnd)}`);
    console.log(`  BEFORE ${show(before)}   AFTER ${show(after)}`);
    if (problem) console.log(`  STOP: ${problem}`);
  }
  if (onCohortDayWithOldDates) console.log(`\nnote: ${onCohortDayWithOldDates} plan(s) already on the cohort day still hold dates on another day. Not touched.`);
  if (inPlaceButLate.length) console.log(`\nnote: plan already on the cohort day and order on the cycle, but the order's dates run later than the months paid. Not touched: ${inPlaceButLate.join(", ")}`);
  const stopped = rows.filter((row) => row.problem).length;
  if (stopped) {
    console.log(`\nSTOPPED: ${stopped} student(s) need a look first. Nothing was written.`);
    process.exitCode = 1;
  } else if (!apply) console.log("\nEvery student ends as expected. Add --apply to write.");
  else console.log(`\nMoved ${await applyPlanReanchor(now)} plan(s).`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
