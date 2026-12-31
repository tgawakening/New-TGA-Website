/**
 * The Sīrah record check: `npm run sirah:overview-debug` by hand, and once a
 * day through app/api/internal/sirah/integrity (.github/workflows/
 * sirah-integrity.yml). READ ONLY. It sorts every direct student into Active /
 * Pending / Left itself, from the stored fields, and compares that with the
 * Overview, student by student. The rules are written out again here on
 * purpose: do not import them from lib/sirah/left-students, lib/sirah/
 * month-owing or sirahStanding, or the check would only prove that the Overview
 * agrees with itself. Only "can open the course" is shared, because the
 * classroom's own rule is the definition.
 *
 * A PROBLEM or MISMATCH must only ever mean a record or a rule is wrong. What
 * is merely worth knowing is a "note", and never fails the check.
 *
 * Where conversions belong: no screen or script moves an existing order between
 * paying and full scholarship (reviewApplication in
 * services/sirah-scholarship-application.service.ts refuses a student who
 * already has an order), so it has been done by editing the record. If one is
 * added, it should be a single audited action beside reviewApplication that
 * cancels any card subscription first, then in one transaction sets the fee and
 * pricingVersion together and clears method, nextBillingAt, accessEndsAt, the
 * cycle fields, the discount and the ledger plan. paidCount, paidMinor and the
 * payment events are history and must stay.
 */
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { cycleDateLabel, dueAfterPayments } from "@/lib/sirah/billing-cycle";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { sirahOverviewTiers } from "@/lib/sirah/overview-tiles";
import { paymentPlanPeriods } from "@/lib/sirah/payment-plan";
import { SCHOLARSHIP_ORDER_VERSION } from "@/lib/sirah/scholarship-application";
import { currentSirahBillingMonth } from "@/services/sirah-cohort.service";
import { sirahAdminOrderWhere } from "@/services/sirah-admin.service";
import { canAccessSirah } from "@/services/sirah-confirmation.service";
import { sirahOverviewCounts, sirahStanding, type SirahStanding } from "@/services/sirah-group.service";
import { canAccessSirahWithPlan } from "@/services/sirah-plan-access.service";

const include = { events: true, ledgerPayments: { select: { id: true } }, paymentPlan: { include: { periods: { include: { payments: true } } } } } satisfies Prisma.SirahOrderInclude;
type Order = Prisma.SirahOrderGetPayload<{ include: typeof include }>;
type Bucket = "Active" | "Pending" | "Left";
const BUCKETS: Bucket[] = ["Active", "Pending", "Left"];
const LEFT_REASONS = ["LEFT_BY_CHOICE", "REMOVED_BY_TGA", "NO_RESPONSE", "OTHER", "NOT_MARKED"] as const;
const PAYMENT_REASONS = ["CARD_FAILED", "STILL_CONTINUING"];
const NOT_SETTLED = ["FAILED", "PROCESSING", "AWAITING_REVIEW"];

const isFree = (o: Order) => o.pricingVersion === SCHOLARSHIP_ORDER_VERSION && o.amountMinor === 0;
const isStopped = (o: Order) => o.enrolmentState === "CANCELLED" || o.cancelledAt !== null;
/** Staff recorded that they left: a leaving type, or a written reason alone. */
const recordedLeft = (o: Order) => isStopped(o) && (o.leftType ? !PAYMENT_REASONS.includes(o.leftType) : Boolean(o.leftReason));

/** Payments stopped because the card failed: staff said so, the payment is still
 * marked failed, or a renewal failed and nothing was paid since. (A first
 * checkout that failed and was then abandoned is not a card that failed.) */
function stoppedByFailedCard(o: Order) {
  if (!isStopped(o) || recordedLeft(o)) return false;
  if (o.leftType) return true;
  const last = [...o.events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);
  return o.method === "STRIPE" && (o.paymentState === "FAILED" || (o.paidCount > 0 && last?.kind === "FAILED"));
}

/** Why a student whose payments are not stopped owes a fee; null = nothing in
 * the record says they do. */
function owesBecause(o: Order, now: Date) {
  if (isFree(o) || ["REFUNDED", "REFUND_PENDING"].includes(o.paymentState)) return null;
  if (o.method === "STRIPE" && NOT_SETTLED.includes(o.paymentState)) return "Stripe retrying or processing";
  if (o.paymentState === "AWAITING_REVIEW") return "receipt waiting for approval";
  if (!o.paidCount && o.paymentState !== "PAID") return "signed up, never paid";
  if (o.paymentState !== "PAID") return "fee unpaid";
  if (o.nextBillingAt && o.nextBillingAt <= now) return "next month due";
  if (o.paymentPlan) {
    const at = new Date(Math.max(now.getTime(), o.paymentPlan.firstDueAt.getTime() + 12 * 3600 * 1000));
    if (paymentPlanPeriods(o.paymentPlan, o.paymentPlan.periods, at).some((p) => p.dueAt <= now && p.paidMinor < p.amountMinor)) return "payment plan month unpaid";
  }
  return !o.nextBillingAt && o.plan === "MONTHLY" && o.paidCount < 12 && o.accessEndsAt && o.accessEndsAt <= now ? "paid months ended" : null;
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

/** Verified payments on record. */
const received = (o: Order) => o.events.filter((event) => event.kind === "FIRST" || event.kind === "RENEWAL").length;

const tally = <T extends string>(keys: readonly T[], values: T[]) =>
  Object.fromEntries(keys.map((key) => [key, values.filter((value) => value === key).length])) as Record<T, number>;

/** The report, and whether every check passed. A payment or an approval landing
 * while it reads would look like a mismatch, so a failure counts only if a
 * second reading fails too. */
export async function checkSirahOverview(now?: Date) {
  const first = await readOnce(now ?? new Date());
  return first.ok ? first : readOnce(now ?? new Date());
}

async function readOnce(now: Date) {
  let failed = 0;
  const lines: string[] = [], print = (text: string) => { lines.push(text); };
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
    // A recorded reason for leaving wins over paid access that is still running.
    if (access && !recordedLeft(o)) buckets.push("Active");
    if (!access && !recordedLeft(o) && owes) buckets.push("Pending");
    if (recordedLeft(o) || (isStopped(o) && !access && !cardFailed)) buckets.push("Left");
    return { o, access, buckets, owes, planOnly: access && !canAccessSirah(o, now), standing: await sirahStanding(o, month.start, now) };
  }));
  type RowOf = (typeof rows)[number];
  const inBucket = (bucket: Bucket) => rows.filter((row) => row.buckets.includes(bucket));
  const references = (list: RowOf[], detail: (row: RowOf) => string = () => "") => list.map((row) => `${row.o.reference}${detail(row)}`);
  const overviewBucket = ({ standing }: RowOf) => (standing === "LEFT" ? "Left" : standing === "PENDING" ? "Pending" : standing === "CHECK" ? "To check" : "Active");
  const fields = ({ o }: RowOf) => `  ${o.plan}/${o.method ?? "no method"}, ${o.enrolmentState}/${o.paymentState}, paid ${o.paidCount}, next billing ${o.nextBillingAt ? cycleDateLabel(o.nextBillingAt) : "-"}, access ends ${o.accessEndsAt ? cycleDateLabel(o.accessEndsAt) : "-"}${isFree(o) ? ", full scholarship" : ""}`;
  const active = inBucket("Active"), pending = inBucket("Pending"), left = inBucket("Left");

  print("READ ONLY report. Sirah Overview: Active / Pending / Left, direct students.");
  print(`${month.monthName} billing month, from ${cycleDateLabel(month.start)}. Run at ${now.toISOString()}.`);

  print("\n1. Every student sorted from the stored fields");
  line("Students", rows.length);
  line("Active: can open the course, and has not left", active.length);
  if (active.some((row) => row.planOnly)) line("  of these, through a paid period on a payment plan", active.filter((row) => row.planOnly).length);
  line("Pending: owes, cannot open the course", pending.length);
  for (const cause of [...new Set(pending.map((row) => row.owes!))].sort()) line(`  ${cause}`, pending.filter((row) => row.owes === cause).length);
  line("Left: genuine departure", left.length);
  line("  reason recorded by staff", left.filter((row) => recordedLeft(row.o)).length);
  line("  payments stopped, no failed card, access over", left.filter((row) => !recordedLeft(row.o)).length);
  const stillOpen = left.filter((row) => row.access);
  if (stillOpen.length) print("  note: left, but the access they paid for has not run out yet:");
  for (const reference of references(stillOpen, fields)) print(`    ${reference}`);

  print("\n2. Each student in exactly one group");
  problem("In two groups", references(rows.filter((row) => row.buckets.length > 1), (row) => `  ${row.buckets.join(" and ")}`),
    "The rules above contradict each other for these students.");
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

  // The list a card opens, read exactly as the Students page reads it.
  for (const [label, bucket] of [["Pending", "Pending"], ["Left", "Left"]] as const) {
    const search = new URLSearchParams(shown.find((tile) => tile.label === label)!.href!.split("?")[1]);
    search.set("partner", "direct");
    const listed = await prisma.sirahOrder.findMany({ where: (await sirahAdminOrderWhere(search, "view", now)).where, select: { id: true, reference: true } });
    const mine = new Set(inBucket(bucket).map((row) => row.o.id)), theirs = new Set(listed.map((o) => o.id));
    problem(`Listed under the ${label} card, but not ${label}`, listed.filter((o) => !mine.has(o.id)).map((o) => o.reference), "The card's link opens a wider list than it counts.");
    problem(`${label}, but missing from the card's list`, references(inBucket(bucket).filter((row) => !theirs.has(row.o.id))), "The card's link opens a shorter list than it counts.");
  }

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

  print("\n6. Full scholarships");
  const programmeOn = ({ o }: RowOf) => !isStopped(o) && (!o.programmeEnd || o.programmeEnd > now);
  problem("Shut out of the course", references(rows.filter((row) => isFree(row.o) && programmeOn(row) && !row.access), fields),
    "A full scholarship always has access.");
  // Stripe or PayPal would go on charging, and the end of that subscription would close the free place.
  problem("Old card subscription still attached", references(rows.filter((row) => isFree(row.o) && programmeOn(row) && row.o.providerSubscriptionId), fields),
    "Cancel it with the provider and clear it from the record.");
  // No fee, never paid anything, and not stored as a scholarship: locked out as if they owed.
  problem("No fee, but not stored as a full scholarship", references(rows.filter((row) => row.o.amountMinor <= 0 && !isFree(row.o) && programmeOn(row) && !received(row.o) && !row.o.ledgerPayments.length), fields),
    "Store it as a full scholarship, or set the fee.");
  // Harmless: neither access, the daily job nor the counts read these for a free place.
  const leftovers = rows.filter((row) => isFree(row.o) && programmeOn(row) && (row.o.method || row.o.nextBillingAt || row.o.paymentPlan));
  if (leftovers.length) print("  note: has access, with details of an earlier paying plan that can be tidied:");
  for (const row of leftovers) print(`    ${row.o.reference}${fields(row)}${row.o.paymentPlan ? ", old payment plan" : ""}`);
  // Their old card subscription ending may be all that closed the place.
  const closedByCard = rows.filter(({ o, access }) => isFree(o) && isStopped(o) && !recordedLeft(o) && !access && o.providerSubscriptionId);
  if (closedByCard.length) print("  note: closed with no leaving reason, after an old card subscription. Check they really left:");
  for (const reference of references(closedByCard)) print(`    ${reference}`);

  // Every verified payment adds one event and one to paidCount, together. A
  // student approved from a payment plan has theirs in the ledger instead, and a
  // free place owes no history.
  print("\n7. Payments recorded");
  problem("Marked paid, with no payment on record", references(rows.filter(({ o }) => !isFree(o) && o.paymentState === "PAID" && !received(o) && !o.ledgerPayments.length), fields),
    "Find the payment and record it, or correct the status.");
  problem("Paid count differs from the payments recorded", references(rows.filter(({ o }) => !isFree(o) && o.paidCount !== received(o)), (row) => `  paid count ${row.o.paidCount}, payments recorded ${received(row.o)}`),
    "The paid count decides access and the next due month.");

  print("\n8. Who is in Pending, and why");
  for (const row of pending) print(`  ${row.o.reference}  ${row.owes}${fields(row)}`);

  print(failed ? `\nNOT all agree: ${failed} check${failed === 1 ? "" : "s"} failed, listed above.` : "\nAll agree.");
  return { ok: failed === 0, failed, report: lines.join("\n") };
}
