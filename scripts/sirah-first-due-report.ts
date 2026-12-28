/**
 * READ ONLY. Lists every direct, non-test Beyond Chronology student with their
 * stored first due date, and flags the ones stored a month (or more) later
 * than their programme start gives (lib/sirah/first-due-report.ts).
 *
 *   npm run sirah:first-due-report
 *
 * For card students flagged late it also reads the Stripe subscription and
 * shows its stop date, and whether a 13th charge would be taken before it.
 *
 * It only reads: database findMany / findUnique and Stripe retrieve. There is
 * no option that writes. The output has names and emails, so do not share it
 * publicly. Run inside the production service console.
 *
 * Left out: partner students, records marked as test (isTest or excluded) and
 * archived (deleted) records. Dates are Pakistan calendar dates.
 */
import "server-only";
import type Stripe from "stripe";
import { prisma } from "../lib/prisma";
import { SIRAH_BATCH, SIRAH_SLUG } from "../lib/sirah/catalog";
import { cycleDateLabel } from "../lib/sirah/billing-cycle";
import { chargeOutlook, firstDueCheck, isLate, methodGroup, type FirstDueFlag, type MethodGroup, type SubscriptionFacts } from "../lib/sirah/first-due-report";
import { sirahBillingCycle } from "../services/sirah-billing-cycle.service";
import { stripeClient, verifyStripeMerchant } from "../services/sirah-online.service";

if (process.argv.length > 2) throw Error("This report takes no options.");

const d = (v: Date | null | undefined) => (v ? cycleDateLabel(v) : "-");
const fromUnix = (v: number | null | undefined) => (typeof v === "number" ? new Date(v * 1000) : null);

function table(head: string[], rows: string[][]) {
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(width[i])).join("  ").trimEnd();
  console.log([line(head), width.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)].join("\n"));
}

const load = () =>
  prisma.sirahOrder.findMany({
    where: { course: { slug: SIRAH_SLUG }, batchCode: SIRAH_BATCH, partnerCode: null, isTest: false, excludedAt: null, archivedAt: null },
    select: {
      plan: true, method: true, paidCount: true, paymentState: true, enrolmentState: true, cancelledAt: true,
      programmeStart: true, nextBillingAt: true, cycleBillingDay: true, cycleGraceDay: true, cycleFirstDueAt: true,
      providerSubscriptionId: true, user: { select: { fullName: true, email: true } },
    },
    orderBy: { createdAt: "asc" },
  });

async function subscriptionFacts(stripe: Stripe, id: string): Promise<SubscriptionFacts> {
  const sub = await stripe.subscriptions.retrieve(id, { expand: ["latest_invoice"] });
  const invoice = typeof sub.latest_invoice === "object" ? sub.latest_invoice : null;
  return {
    status: sub.status,
    nextCharge: fromUnix(sub.items?.data[0]?.current_period_end),
    stopsAt: fromUnix(sub.cancel_at),
    stopsAtPeriodEnd: sub.cancel_at_period_end,
    unpaidInvoice: !!invoice && ["draft", "open"].includes(invoice.status ?? ""),
  };
}

function outlookText(facts: SubscriptionFacts, paidCount: number) {
  const o = chargeOutlook(facts, paidCount);
  if (o.kind === "OVER") return `YES: ${o.total} payments in all, 13th ${o.thirteenth ? `on ${d(o.thirteenth)}` : "is the unpaid invoice"}`;
  if (o.kind === "OK") return `no (${o.total} payments in all)`;
  if (o.kind === "NO STOP DATE") return "YES: no stop date is set";
  return o.kind === "ENDED" ? "no (subscription ended)" : "unknown (no next charge date)";
}

async function main() {
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");
  const cohort = await sirahBillingCycle();
  const rows = (await load()).map((order) => ({ order, ...firstDueCheck(order, cohort), group: methodGroup(order.method) }));
  const rank = (flag: FirstDueFlag) => (isLate(flag) ? 0 : flag === "OTHER MISMATCH" || flag === "NO START DATE" ? 1 : flag === "CORRECT" ? 2 : 3);
  rows.sort((a, b) => rank(a.flag) - rank(b.flag) || a.group.localeCompare(b.group));

  console.log(`READ ONLY report. Beyond Chronology, direct students, test records left out. ${rows.length} students.\n`);
  table(
    ["First due check", "Name", "Email", "Plan", "Method", "Paid", "Programme start", "Stored first due", "Correct first due", "Next billing", "Status"],
    rows.map(({ order: o, flag, correct }) => [
      flag, o.user.fullName || "-", o.user.email, o.plan, o.method ?? "-", String(o.paidCount), d(o.programmeStart), d(o.cycleFirstDueAt), d(correct), d(o.nextBillingAt),
      `${o.enrolmentState}/${o.paymentState}${o.cancelledAt ? " (cancelled)" : ""}`,
    ]),
  );

  const lateCards = rows.filter((r) => isLate(r.flag) && r.group === "Card (Stripe)");
  console.log(`\nCard students flagged late: ${lateCards.length}`);
  if (lateCards.length) {
    let stripe: Stripe | null = null;
    try {
      stripe = stripeClient();
      await verifyStripeMerchant(stripe);
    } catch (error) {
      stripe = null;
      console.log(`Stripe could not be read: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    const out: string[][] = [];
    // Five at a time, to stay well inside Stripe's rate limit.
    for (let i = 0; i < lateCards.length; i += 5)
      out.push(...(await Promise.all(lateCards.slice(i, i + 5).map(async ({ order: o }) => {
        const who = [o.user.fullName || "-", o.user.email, String(o.paidCount)];
        if (!o.providerSubscriptionId) return [...who, "no subscription", "-", "-", "no (no subscription)"];
        if (!stripe) return [...who, "not read", "-", "-", "unknown"];
        try {
          const f = await subscriptionFacts(stripe, o.providerSubscriptionId);
          return [...who, f.status, d(f.nextCharge), f.stopsAtPeriodEnd ? `${d(f.nextCharge)} (period end)` : d(f.stopsAt), outlookText(f, o.paidCount)];
        } catch (error) {
          return [...who, "not read", "-", "-", `unknown: ${error instanceof Error ? error.message : "Stripe error"}`];
        }
      }))));
    table(["Name", "Email", "Paid", "Subscription", "Next charge", "Stops on", "Risk of a 13th charge"], out);
  }

  const flags: FirstDueFlag[] = ["MONTH LATE", "2+ MONTHS LATE", "CORRECT", "OTHER MISMATCH", "NO FIRST DUE", "NO START DATE", "NOT MONTHLY"];
  const groups: MethodGroup[] = ["Manual", "Card (Stripe)", "PayPal", "No / other method"];
  const count = (group: MethodGroup | null, flag: FirstDueFlag | null) => String(rows.filter((r) => (!group || r.group === group) && (!flag || r.flag === flag)).length);
  console.log("\nSummary");
  table(["Method", ...flags, "Total"], [...groups.map((g) => [g, ...flags.map((f) => count(g, f)), count(g, null)]), ["All", ...flags.map((f) => count(null, f)), count(null, null)]]);
  console.log("\nNothing was changed.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
