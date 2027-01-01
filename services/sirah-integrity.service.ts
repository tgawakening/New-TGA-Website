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
 * An existing order moves between paying and full scholarship only through
 * services/sirah-conversion.service.ts, which clears what described the old
 * arrangement. Editing the record by hand is what leaves the leftovers and old
 * subscriptions section 6 looks for.
 */
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sirahMonthPill } from "@/lib/sirah/month-owing";
import { cycleDateLabel, dueAfterPayments } from "@/lib/sirah/billing-cycle";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { sirahOverviewTiers } from "@/lib/sirah/overview-tiles";
import { paymentPlanPeriods } from "@/lib/sirah/payment-plan";
import { SCHOLARSHIP_ORDER_VERSION } from "@/lib/sirah/scholarship-application";
import { currentSirahBillingMonth } from "@/services/sirah-cohort.service";
import { sirahAdminOrderWhere } from "@/services/sirah-admin.service";
import { canAccessSirah } from "@/services/sirah-confirmation.service";
import { sirahOverviewCounts, sirahStanding, type SirahStanding } from "@/services/sirah-group.service";
import { sirahOwedMonths, sirahPlanPaidTo } from "./sirah-paid-through.service";
import { CONVERTED_PAYING_PRICING_VERSION } from "@/lib/sirah/standard-monthly";
import { canAccessSirahWithPlan } from "@/services/sirah-plan-access.service";

const include = { events: true, ledgerPayments: { select: { id: true } }, paymentPlan: { include: { periods: { include: { payments: true } } } } } satisfies Prisma.SirahOrderInclude;
type Order = Prisma.SirahOrderGetPayload<{ include: typeof include }>;
type Bucket = "Active" | "Pending" | "Left";
const BUCKETS: Bucket[] = ["Active", "Pending", "Left"];
const LEFT_REASONS = ["LEFT_BY_CHOICE", "REMOVED_BY_TGA", "NO_RESPONSE", "OTHER", "NOT_MARKED"] as const;
const PAYMENT_REASONS = ["CARD_FAILED", "STILL_CONTINUING"];
const NOT_SETTLED = ["FAILED", "PROCESSING", "AWAITING_REVIEW"];

const isReceipt = (event: { kind: string }) => event.kind === "FIRST" || event.kind === "RENEWAL";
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

/** A calendar month in Pakistan, as a running number. */
const monthOf = (at: Date) => { const local = new Date(at.getTime() + 5 * 3600 * 1000); return local.getUTCFullYear() * 12 + local.getUTCMonth(); };
const monthText = (month: number) => new Date(Date.UTC(Math.floor(month / 12), month % 12, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** The months fully paid on a student's payment plan. */
const settledOnPlan = (o: Order) => (o.paymentPlan?.periods ?? []).filter((period) => {
  const money = period.payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  return money > 0 && money >= period.amountMinor;
}).map((period) => { const [year, month] = period.periodMonth.split("-").map(Number); return year * 12 + month - 1; });

/** The last month a manual monthly student has paid for: one month for each
 * payment, from the month they started, or the latest month settled on their
 * payment plan. Needs no cohort-cycle fields. Null = the payments do not decide
 * it (free, full plan, card subscription, stopped, refunded, converted, never paid). */
function paidTo(o: Order) {
  if (o.plan !== "MONTHLY" || isFree(o) || o.providerSubscriptionId || isStopped(o) || !["ACTIVE", "PENDING"].includes(o.enrolmentState) ||
      ["REFUNDED", "REFUND_PENDING"].includes(o.paymentState) || o.pricingVersion === CONVERTED_PAYING_PRICING_VERSION) return null;
  const first = o.programmeStart ?? o.events.filter(isReceipt).map((event) => event.createdAt).sort((a, b) => a.getTime() - b.getTime())[0];
  const counted = first && o.paidCount > 0 ? monthOf(first) + Math.min(o.paidCount, 12) - 1 : null;
  const settled = settledOnPlan(o);
  const months = counted === null ? settled : [...settled, counted];
  return months.length ? { month: Math.max(...months), last: counted === null ? Infinity : monthOf(first!) + 11 } : null;
}
/** Paid for some months, but not for the billing month starting at `monthStart`. */
function behind(o: Order, monthStart: Date) {
  const paid = paidTo(o), month = monthOf(monthStart);
  return paid !== null && month > paid.month && month <= paid.last;
}

/** Why a student whose payments are not stopped owes a fee; null = nothing in
 * the record says they do. */
function owesBecause(o: Order, monthStart: Date, now: Date) {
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
  if (behind(o, monthStart)) return "paid for an earlier month only";
  return !o.nextBillingAt && o.plan === "MONTHLY" && o.paidCount < 12 && o.accessEndsAt && o.accessEndsAt <= now ? "paid months ended" : null;
}

/** How an Active student is covered, from the stored payments and dates. */
function coveredBy(o: Order, monthStart: Date, now: Date): SirahStanding {
  if (isFree(o)) return "SCHOLARSHIP";
  const due = isStopped(o) ? (o.plan === "MONTHLY" && o.paidCount < 12 ? dueAfterPayments(o, o.paidCount) : null) : o.nextBillingAt;
  const paid = o.enrolmentState !== "PENDING" && (o.paidCount > 0 || o.paymentState === "PAID") &&
    !behind(o, monthStart) && (
      // A plan payment leaves the order's own date and payment state as they were.
      (!isStopped(o) && !["REFUNDED", "REFUND_PENDING"].includes(o.paymentState) && settledOnPlan(o).includes(monthOf(monthStart))) ||
      (!NOT_SETTLED.includes(o.paymentState) && (!due || due > monthStart)));
  if (paid) return "PAID";
  return o.graceAccessUntil && o.graceAccessUntil > now && o.enrolmentState !== "CANCELLED" ? "PAY_LATER" : "DUE";
}

/** Verified payments on record. */
const received = (o: Order) => o.events.filter(isReceipt).length;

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

  // What the site itself says, to be compared with the rules above.
  const siteOwes = await sirahOwedMonths({ id: { in: orders.map((o) => o.id) } }, month.start, now);
  const sitePaidTo = await sirahPlanPaidTo({ id: { in: orders.map((o) => o.id) } }, month.start, now);
  const shownAs = (o: Order) => ({ ...o, owedMonth: siteOwes.get(o.id) ?? null, planPaidTo: sitePaidTo.get(o.id) ?? null });

  const rows = await Promise.all(orders.map(async (o) => {
    const access = await canAccessSirahWithPlan(o, now);
    const buckets: Bucket[] = [], cardFailed = stoppedByFailedCard(o);
    const owes = isStopped(o) ? (cardFailed ? "Stripe cancelled, or stopped, after a failed card" : null) : owesBecause(o, month.start, now);
    // Each question is asked on its own, so a student can land in two or none.
    // A recorded reason for leaving wins over paid access that is still running.
    if (access && !recordedLeft(o)) buckets.push("Active");
    if (!access && !recordedLeft(o) && owes) buckets.push("Pending");
    if (recordedLeft(o) || (isStopped(o) && !access && !cardFailed)) buckets.push("Left");
    return { o, access, buckets, owes, planOnly: access && !canAccessSirah(o, now), standing: await sirahStanding(shownAs(o), month.start, now) };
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

  // A record can still read PAID from an earlier month, above all an older
  // "Monthly plan" one with no cohort-cycle fields.
  print(`\n8. Manual monthly students who paid for an earlier month and owe ${month.monthName}`);
  const late = rows.filter((row) => behind(row.o, month.start)), legacy = late.filter((row) => row.o.cycleBillingDay === null);
  line("Students", late.length);
  line("  of these, on older records with no cohort cycle", legacy.length);
  const badge = ({ o }: RowOf) => { const pill = sirahMonthPill(shownAs(o), { name: month.monthName, start: month.start }, now); return pill?.paid === false ? pill.label : "Paid"; };
  problem("Payment badge does not say they owe", references(late.filter((row) => badge(row) === "Paid"), fields), "The Students list shows them as paid.");
  problem("Shown as owing, but paid for the month", references(rows.filter((row) => siteOwes.has(row.o.id) && !behind(row.o, month.start)), fields), "The Students list says they owe.");
  const owing = new Set((await prisma.sirahOrder.findMany({ where: (await sirahAdminOrderWhere(new URLSearchParams({ payment: "MONTH_PENDING", partner: "direct" }), "view", now)).where, select: { id: true } })).map((o) => o.id));
  problem(`Missing from the "${month.monthName} pending" list`, references(late.filter((row) => !owing.has(row.o.id)), fields), "The payment filter leaves them out.");
  problem(`Counted as ${month.monthName} paid`, references(late.filter((row) => row.standing === "PAID"), fields), "The Overview counts them as paid.");
  for (const row of late) print(`  ${row.o.reference}  paid through ${monthText(paidTo(row.o)!.month)}, badge "${badge(row)}", ${overviewBucket(row)}${row.o.cycleBillingDay === null ? ", older record" : ""}`);

  print("\n9. Who is in Pending, and why");
  for (const row of pending) print(`  ${row.o.reference}  ${row.owes}${fields(row)}`);

  print(failed ? `\nNOT all agree: ${failed} check${failed === 1 ? "" : "s"} failed, listed above.` : "\nAll agree.");
  return { ok: failed === 0, failed, report: lines.join("\n") };
}
