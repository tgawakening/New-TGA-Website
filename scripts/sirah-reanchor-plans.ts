/**
 * Moves monthly payment plans that follow the student's sign-up day (30, 29,
 * 27 …) to the cohort billing day, each date staying in its own month.
 *
 *   Dry run (default):  npm run sirah:reanchor-plans
 *   Write:              npm run sirah:reanchor-plans -- --apply
 *
 * DRY_RUN=1 forces a dry run. The dry run writes nothing and shows each
 * student's email, course access and Overview standing before and after, both
 * from the site's own rules. Expected: PAID stays PAID; DUE or PENDING ends as
 * PENDING. If any student ends otherwise, nothing is written for anyone.
 *
 * Only plan and period dates change. Each plan gets a PAYMENT_PLAN_REANCHORED
 * audit row holding its old dates. Prints emails: run it inside the production
 * service console, and do not paste the output in public.
 */
import "server-only";
import { prisma } from "../lib/prisma";
import { applyPlanReanchor, reviewPlanReanchor, type PlanState } from "../services/sirah-plan-reanchor.service";

const args = process.argv.slice(2);
for (const arg of args) if (arg !== "--apply") throw Error(`Unknown option ${arg}`);
const apply = args.includes("--apply") && !["1", "true"].includes((process.env.DRY_RUN ?? "").toLowerCase());

const day = (date: Date) => date.toISOString().slice(0, 10);
const show = (state: PlanState | null) => (state ? `${state.standing} (access ${state.access ? "open" : "closed"})` : "not worked out");

async function main() {
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");
  const now = new Date();
  const { cycle, month, rows, onCohortDayWithOldDates } = await reviewPlanReanchor(now);
  console.log(`${apply ? "APPLY" : "DRY RUN: nothing is written"}. ${now.toISOString()}, ${month.monthName} billing month. Cohort day ${cycle.billingDay}, grace day ${cycle.graceDay}.`);
  console.log(`Plans not on the cohort day: ${rows.length}\n`);
  for (const { plan, order, change, before, after, problem, signUpSchedule } of rows) {
    console.log(`${order.user.email}  ${order.reference}  ${order.method ?? "no method"}, ${order.enrolmentState}/${order.paymentState}, paid count ${order.paidCount}${order.archivedAt || order.excludedAt ? " [archived or excluded]" : ""}`);
    if (change) {
      console.log(`  billing day ${plan.billingDay} -> ${change.billingDay}, first due ${day(plan.firstDueAt)} -> ${day(change.firstDueAt)}${plan.changeAt && change.changeAt ? `, amount change ${day(plan.changeAt)} -> ${day(change.changeAt)}` : ""}`);
      console.log(`  periods: ${plan.periods.map((period) => `${period.periodMonth} due ${day(period.dueAt)} -> ${day(change.periods.find((item) => item.id === period.id)!.dueAt)}${period.payments.length ? " (has payment)" : ""}`).join(", ") || "none saved"}`);
    }
    console.log(`  BEFORE ${show(before)}   AFTER ${show(after)}`);
    if (signUpSchedule) console.log("  note: the order itself has no cohort cycle, so its own access dates still follow the sign-up day; moving the plan does not change those.");
    if (problem) console.log(`  STOP: ${problem}`);
  }
  if (onCohortDayWithOldDates) console.log(`\nnote: ${onCohortDayWithOldDates} plan(s) already on the cohort day still hold dates on another day. Not touched.`);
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
