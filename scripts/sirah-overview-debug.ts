/**
 * READ ONLY. Prints the Sīrah Overview counts (sirahOverviewCounts, direct
 * students, current billing month), checks that they add up, and explains the
 * students who are easy to misread: open "pay later" grants, and enrolments
 * that are active although the order's own access dates have lapsed.
 *
 *   npm run sirah:overview-debug
 *
 * It only reads, and there is no option that writes. It prints counts and
 * registration references, with no names or emails. Run inside the production
 * service console.
 */
import "server-only";
import type { SirahOrder } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { INCLUDED_ORDERS } from "../lib/sirah/admin-records";
import { cycleAccessCeiling, cycleDateLabel, orderCycle } from "../lib/sirah/billing-cycle";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { sirahGraceAccessActive, sirahIsFullScholarship } from "../lib/sirah/fee-status";
import { sirahOverviewTiers } from "../lib/sirah/overview-tiles";
import { partnerOrderWhere } from "../lib/sirah/partners";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";
import { isManualMonthlyMethod } from "../lib/sirah/standard-monthly";
import { currentSirahBillingMonth } from "../services/sirah-cohort.service";
import { addMonthsClamped, canAccessSirah } from "../services/sirah-confirmation.service";
import { sirahOverviewCounts, sirahStanding } from "../services/sirah-group.service";

const PARTNER = "direct";
const d = (value: Date | null) => (value ? cycleDateLabel(value) : "-");
const line = (label: string, value: number | string) => console.log(`  ${label.padEnd(62)}${String(value).padStart(6)}`);

/** Which conditions of canAccessSirah the order fails, in words. */
function lapsedBecause(o: SirahOrder, now: Date) {
  const why: string[] = [];
  if (o.programmeEnd && o.programmeEnd <= now) why.push(`programme ended ${d(o.programmeEnd)}`);
  if (o.accessEndsAt && o.accessEndsAt <= now) why.push(`access end date passed ${d(o.accessEndsAt)}`);
  if (o.plan === "MONTHLY" && isManualMonthlyMethod(o.method)) {
    const end = orderCycle(o) ? cycleAccessCeiling(o) : o.programmeStart && addMonthsClamped(o.programmeStart, Math.min(o.paidCount, 12));
    if (end && end <= now) why.push(`its ${o.paidCount} recorded payment(s) cover up to ${d(end)}`);
  }
  if (!o.paidCount && o.pricingVersion !== SCHOLARSHIP_ORDER_VERSION) why.push("no payment recorded on the order");
  return why.join("; ") || "unknown";
}

async function main() {
  if (process.argv.length > 2) throw Error("This report takes no options.");
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");

  // One clock and one month for everything below.
  const now = new Date();
  const month = await currentSirahBillingMonth(now);
  const c = await sirahOverviewCounts(month.start, PARTNER, now);

  console.log("READ ONLY report. Sirah Overview counts, direct students.");
  console.log(`Billing month from ${d(month.start)}. Run at ${now.toISOString()}.\n`);
  console.log("sirahOverviewCounts() returned:");
  console.log(JSON.stringify(c, null, 2));
  line("activeOwing (activePaying - paidThisMonth)", c.activePaying - c.paidThisMonth);

  console.log("\n1. The lines on the Overview");
  for (const { title, caption } of Object.values(sirahOverviewTiers(c, month.monthName, true))) console.log(`  ${title}: ${caption}`);
  const active = c.accessPaid + c.accessScholarships + c.accessPayLater + c.accessDue;
  const total = c.withAccess + c.owesNoAccess + c.left;
  console.log(active === c.withAccess && total === c.total ? "  Both sums add up." : `  DOES NOT ADD UP: active ${active} / ${c.withAccess}, total ${total} / ${c.total}`);

  const orders = await prisma.sirahOrder.findMany({
    where: { course: { slug: SIRAH_SLUG }, ...INCLUDED_ORDERS, ...partnerOrderWhere(PARTNER) },
    orderBy: { createdAt: "asc" },
  });
  const rows = await Promise.all(orders.map(async (o) => ({ o, standing: await sirahStanding(o, month.start, now) })));

  const granted = rows.filter(({ o }) => sirahGraceAccessActive(o, now));
  console.log("\n2. Open pay-later grants, by enrolment");
  line("all open grants", granted.length);
  for (const state of ["ACTIVE", "COMPLETED", "PENDING"]) {
    const set = granted.filter(({ o }) => o.enrolmentState === state);
    line(`${state}: can open the course`, set.filter(({ o }) => canAccessSirah(o, now)).length);
    line(`${state}: cannot open the course`, set.filter(({ o }) => !canAccessSirah(o, now)).length);
  }
  for (const { o } of granted.filter(({ o }) => !canAccessSirah(o, now)))
    console.log(`  No access despite the grant: ${o.reference} (${o.cancelledAt ? `cancelled ${d(o.cancelledAt)}` : lapsedBecause(o, now)})`);

  // Enrolment ACTIVE / COMPLETED, but the order's own dates give no access.
  const lapsed = rows.filter(({ o }) => ["ACTIVE", "COMPLETED"].includes(o.enrolmentState) && !o.cancelledAt && !canAccessSirah(o, now));
  console.log("\n3. Enrolment active, order's own access lapsed");
  line("students", lapsed.length);
  for (const { o, standing } of lapsed) {
    console.log(`  ${o.reference}  ${sirahIsFullScholarship(o) ? "scholarship" : "paying"}  ${o.plan}/${o.method ?? "no method"}  ${o.enrolmentState}/${o.paymentState}  next billing ${d(o.nextBillingAt)}`);
    console.log(`    why: ${lapsedBecause(o, now)}`);
    console.log(`    classroom: ${standing === "PENDING" || standing === "LEFT" ? "LOCKED OUT" : "open, through a paid period on their monthly plan"}`);
  }
  console.log("\nNothing was changed.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
