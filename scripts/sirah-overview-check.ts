/**
 * The check behind `npm run sirah:overview-debug` (scripts/sirah-overview-debug.ts).
 * READ ONLY. It sorts every direct student into Active / Pending / Left itself,
 * from the stored fields, and compares that with the Overview, student by
 * student. The rules are written out again here on purpose: do not import them
 * from lib/sirah/left-students, lib/sirah/month-owing or sirahStanding, or the
 * check would only prove that the Overview agrees with itself. Only "can open
 * the course" is shared, because the classroom's own rule is the definition.
 */
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { cycleDateLabel, dueAfterPayments } from "../lib/sirah/billing-cycle";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { sirahOverviewTiers } from "../lib/sirah/overview-tiles";
import { paymentPlanPeriods } from "../lib/sirah/payment-plan";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";
import { currentSirahBillingMonth } from "../services/sirah-cohort.service";
import { canAccessSirah } from "../services/sirah-confirmation.service";
import { sirahOverviewCounts, sirahStanding, type SirahStanding } from "../services/sirah-group.service";
import { canAccessSirahWithPlan } from "../services/sirah-plan-access.service";

const include = { events: true, paymentPlan: { include: { periods: { include: { payments: true } } } } } satisfies Prisma.SirahOrderInclude;
type Order = Prisma.SirahOrderGetPayload<{ include: typeof include }>;
type Bucket = "Active" | "Pending" | "Left";
const BUCKETS: Bucket[] = ["Active", "Pending", "Left"];
const LEFT_REASONS = ["LEFT_BY_CHOICE", "REMOVED_BY_TGA", "OTHER", "NOT_MARKED"] as const;
const PAYMENT_REASONS = ["CARD_FAILED", "STILL_CONTINUING"];
const NOT_SETTLED = ["FAILED", "PROCESSING", "AWAITING_REVIEW"];

const isFree = (o: Order) => o.pricingVersion === SCHOLARSHIP_ORDER_VERSION && o.amountMinor === 0;
const isStopped = (o: Order) => o.enrolmentState === "CANCELLED" || o.cancelledAt !== null;
/** Staff recorded that they left: a leaving type, or a written reason alone. */
const recordedLeft = (o: Order) => isStopped(o) && (o.leftType ? !PAYMENT_REASONS.includes(o.leftType) : Boolean(o.leftReason));

/** Payments stopped because the card failed: staff said so, or the last thing
 * Stripe reported for this student was a failed charge. */
function stoppedByFailedCard(o: Order) {
  if (!isStopped(o) || recordedLeft(o)) return false;
  if (o.leftType) return true;
  const last = [...o.events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);
  return o.method === "STRIPE" && (o.paymentState === "FAILED" || last?.kind === "FAILED");
}

/** Why a student whose payments are not stopped owes a fee; null = nothing in
 * the record says they do. */
function owesBecause(o: Order, now: Date) {
  if (isFree(o) || ["REFUNDED", "REFUND_PENDING"].includes(o.paymentState)) return null;
  if (o.method === "STRIPE" && NOT_SETTLED.includes(o.paymentState)) return "Stripe retrying or processing";
  if (o.paymentState === "AWAITING_REVIEW") return "receipt waiting for approval";
  if (!o.paidCount && o.paymentState !== "PAID") return "signed up, never paid";
  if (o.paymentState !== "PAID") return "fee unpaid";
  if (o.nextBillingAt) return o.nextBillingAt <= now ? "next month due" : null;
  if (o.paymentPlan) {
    const at = new Date(Math.max(now.getTime(), o.paymentPlan.firstDueAt.getTime() + 12 * 3600 * 1000));
    if (paymentPlanPeriods(o.paymentPlan, o.paymentPlan.periods, at).some((p) => p.dueAt <= now && p.paidMinor < p.amountMinor)) return "payment plan month unpaid";
  }
  return o.plan === "MONTHLY" && o.paidCount < 12 && o.accessEndsAt && o.accessEndsAt <= now ? "paid months ended" : null;
}

/** How an Active student is covered, from the stored payments and dates. */
function coveredBy(o: Order, monthStart: Date, now: Date): SirahStanding {
  if (isFree(o)) return "SCHOLARSHIP";
  const due = isStopped(o) ? (o.plan === "MONTHLY" && o.paidCount < 12 ? dueAfterPayments(o, o.paidCount) : null) : o.nextBillingAt;
  const paid = o.enrolmentState !== "PENDING" && (o.paidCount > 0 || o.paymentState === "PAID") &&
    !NOT_SETTLED.includes(o.paymentState) && (!due || due > monthStart);
  if (paid) return "PAID";
  return o.graceAccessUntil && o.graceAccessUntil > now && o.enrolmentState !== "CANCELLED" ? "PAY_LATER" : "DUE";
}

const tally = <T extends string>(keys: readonly T[], values: T[]) =>
  Object.fromEntries(keys.map((key) => [key, values.filter((value) => value === key).length])) as Record<T, number>;

/** Prints the report. True only when every check passed. */
export async function checkSirahOverview(now: Date, print: (line: string) => void = console.log) {
  let failed = 0;
  const line = (label: string, value: number | string) => print(`  ${label.padEnd(52)}${String(value).padStart(6)}`);
  const check = (label: string, mine: number, shown: number) => {
    if (mine !== shown) failed++;
    print(mine === shown ? `  ok        ${label}: ${mine}` : `  MISMATCH  ${label}: independent ${mine}, Overview ${shown}`);
  };
  const problem = (title: string, references: string[], why: string) => {
    if (!references.length) return print(`  ok        ${title}: 0`);
    failed++;
    print(`  PROBLEM   ${title}: ${references.length}. ${why}`);
    for (const reference of references) print(`              ${reference}`);
  };

  const month = await currentSirahBillingMonth(now);
  const c = await sirahOverviewCounts(month.start, "direct", now);
  // Every record of the course; who counts is decided here, not in the query.
  const everyone = await prisma.sirahOrder.findMany({ where: { course: { slug: SIRAH_SLUG } }, include, orderBy: { createdAt: "asc" } });
  const orders = everyone.filter((o) => !o.excludedAt && !o.archivedAt && !o.partnerCode);

  const rows = await Promise.all(orders.map(async (o) => {
    const access = await canAccessSirahWithPlan(o, now);
    const buckets: Bucket[] = [], cardFailed = stoppedByFailedCard(o);
    const owes = isStopped(o) ? (cardFailed ? "Stripe cancelled, or stopped, after a failed card" : null) : owesBecause(o, now);
    // Each question is asked on its own, so a student can land in two or none.
    if (access) buckets.push("Active");
    if (!access && !recordedLeft(o) && owes) buckets.push("Pending");
    if (recordedLeft(o) || (isStopped(o) && !access && !cardFailed)) buckets.push("Left");
    return { o, buckets, owes, planOnly: access && !canAccessSirah(o, now), standing: await sirahStanding(o, month.start, now) };
  }));
  type RowOf = (typeof rows)[number];
  const inBucket = (bucket: Bucket) => rows.filter((row) => row.buckets.includes(bucket));
  const references = (list: RowOf[], detail: (row: RowOf) => string = () => "") => list.map((row) => `${row.o.reference}${detail(row)}`);
  const overviewBucket = ({ standing }: RowOf): Bucket => (standing === "LEFT" ? "Left" : standing === "PENDING" ? "Pending" : "Active");
  const fields = ({ o }: RowOf) => `  ${o.plan}/${o.method ?? "no method"}, ${o.enrolmentState}/${o.paymentState}, paid ${o.paidCount}, next billing ${o.nextBillingAt ? cycleDateLabel(o.nextBillingAt) : "-"}, access ends ${o.accessEndsAt ? cycleDateLabel(o.accessEndsAt) : "-"}${isFree(o) ? ", full scholarship" : ""}`;
  const active = inBucket("Active"), pending = inBucket("Pending"), left = inBucket("Left");

  print("READ ONLY report. Sirah Overview: Active / Pending / Left, direct students.");
  print(`${month.monthName} billing month, from ${cycleDateLabel(month.start)}. Run at ${now.toISOString()}.`);

  print("\n1. Every student sorted from the stored fields");
  line("Students", rows.length);
  line("Active: can open the course now", active.length);
  if (active.some((row) => row.planOnly)) line("  of these, through a paid period on a payment plan", active.filter((row) => row.planOnly).length);
  line("Pending: owes, cannot open the course", pending.length);
  for (const cause of [...new Set(pending.map((row) => row.owes!))].sort()) line(`  ${cause}`, pending.filter((row) => row.owes === cause).length);
  line("Left: genuine departure", left.length);
  line("  reason recorded by staff", left.filter((row) => recordedLeft(row.o)).length);
  line("  payments stopped, no failed card, access over", left.filter((row) => !recordedLeft(row.o)).length);

  print("\n2. Each student in exactly one group");
  problem("In two groups", references(rows.filter((row) => row.buckets.length > 1), (row) => `  ${row.buckets.join(" and ")}`),
    "Recorded as left, but can still open the course. The Overview shows them as Left.");
  problem("In no group", references(rows.filter((row) => !row.buckets.length), fields),
    "Cannot open the course, has not left, and nothing in the record says they owe.");

  print("\n3. Against the Overview");
  const shown = sirahOverviewTiers(c, month.monthName, true).standing.tiles;
  const card = (label: string) => shown.find((tile) => tile.label === label)?.value ?? NaN;
  check("Total registered", rows.length, card("Total registered"));
  for (const bucket of BUCKETS) check(bucket, inBucket(bucket).length, card(bucket));
  // Equal totals can hide two students swapped between groups, so compare each.
  problem("Students the Overview puts in a different group",
    references(rows.filter((row) => row.buckets.length === 1 && row.buckets[0] !== overviewBucket(row)), (row) => `  independent ${row.buckets[0]}, Overview ${overviewBucket(row)}`),
    "The rule and the stored fields disagree.");

  print("\n4. The parts of each card");
  const cover = tally(["PAID", "SCHOLARSHIP", "PAY_LATER", "DUE"], active.map((row) => coveredBy(row.o, month.start, now)));
  check(`Active, ${month.monthName} paid`, cover.PAID, c.accessPaid);
  check("Active, scholarship", cover.SCHOLARSHIP, c.accessScholarships);
  check("Active, pay-later", cover.PAY_LATER, c.accessPayLater);
  check(`Active, ${month.monthName} due with access still open`, cover.DUE, c.accessDue);
  const stripe = pending.filter((row) => row.o.method === "STRIPE").length;
  check("Pending, manual", pending.length - stripe, c.owesNoAccessSplit.manual);
  check("Pending, Stripe", stripe, c.owesNoAccessSplit.stripe);
  const paypal = pending.filter((row) => row.o.method === "PAYPAL").length;
  if (paypal) line("  note: PayPal students counted under manual", paypal);
  const reasons = tally(LEFT_REASONS, left.map(({ o }) =>
    recordedLeft(o) ? LEFT_REASONS.find((type) => type === o.leftType) ?? "OTHER" : "NOT_MARKED"));
  for (const reason of LEFT_REASONS) check(`Left, ${reason}`, reasons[reason], c.leftBreakdown[reason]);

  print("\n5. The Overview's own sums");
  const adds = (label: string, parts: number[], total: number) => {
    const sum = parts.reduce((a, b) => a + b, 0);
    if (sum !== total) failed++;
    print(`  ${sum === total ? "ok      " : "MISMATCH"}  ${label}: ${parts.join(" + ")} = ${sum}${sum === total ? "" : `, but the card shows ${total}`}`);
  };
  adds(`Active = ${month.monthName} paid + scholarship + pay-later${c.accessDue ? ` + ${month.monthName} due` : ""}`,
    [c.accessPaid, c.accessScholarships, c.accessPayLater, ...(c.accessDue ? [c.accessDue] : [])], card("Active"));
  adds("Pending = manual + Stripe", [c.owesNoAccessSplit.manual, c.owesNoAccessSplit.stripe], card("Pending"));
  adds("Left = its reasons", LEFT_REASONS.map((reason) => c.leftBreakdown[reason]), card("Left"));
  adds("Total = Active + Pending + Left", BUCKETS.map(card), card("Total registered"));

  print(failed ? `\nNOT all agree: ${failed} check${failed === 1 ? "" : "s"} failed, listed above.` : "\nAll agree.");
  return failed === 0;
}
