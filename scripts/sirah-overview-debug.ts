/**
 * READ ONLY. Prints the Sīrah Overview counts (sirahOverviewCounts, direct
 * students, current billing month) and cross-checks them student by student.
 *
 *   npm run sirah:overview-debug
 *
 * It only reads, and there is no option that writes. The output is counts
 * only, with no names or emails. Run inside the production service console.
 */
import "server-only";
import { prisma } from "../lib/prisma";
import { INCLUDED_ORDERS } from "../lib/sirah/admin-records";
import { cycleDateLabel } from "../lib/sirah/billing-cycle";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { sirahGraceAccessActive, sirahIsFullScholarship } from "../lib/sirah/fee-status";
import { sirahHasLeft } from "../lib/sirah/left-students";
import { sirahOwesMonth } from "../lib/sirah/month-owing";
import { partnerOrderWhere } from "../lib/sirah/partners";
import { currentSirahBillingMonth } from "../services/sirah-cohort.service";
import { canAccessSirah } from "../services/sirah-confirmation.service";
import { sirahOverviewCounts } from "../services/sirah-group.service";

const PARTNER = "direct";

const line = (label: string, value: number | string, indent = 2) =>
  console.log(`${" ".repeat(indent)}${label.padEnd(64 - indent)}${String(value).padStart(6)}`);

async function main() {
  if (process.argv.length > 2) throw Error("This report takes no options.");
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");

  // One clock and one month for the counts and the cross-checks.
  const now = new Date();
  const month = await currentSirahBillingMonth(now);
  const counts = await sirahOverviewCounts(month.start, PARTNER, now);
  // The service does not return activeOwing; it sets paidThisMonth = activePaying - activeOwing.
  const activeOwing = counts.activePaying - counts.paidThisMonth;

  // The same scope as `total`.
  const orders = await prisma.sirahOrder.findMany({
    where: { course: { slug: SIRAH_SLUG }, ...INCLUDED_ORDERS, ...partnerOrderWhere(PARTNER) },
    select: {
      enrolmentState: true, paymentState: true, paidCount: true, plan: true, method: true, pricingVersion: true,
      amountMinor: true, programmeStart: true, programmeEnd: true, accessEndsAt: true, graceAccessUntil: true,
      cancelledAt: true, leftType: true, nextBillingAt: true,
      cycleBillingDay: true, cycleGraceDay: true, cycleFirstDueAt: true,
    },
  });
  const rows = orders.map((o) => {
    // sirahActiveStudents: enrolled and not cancelled.
    const active = ["ACTIVE", "COMPLETED"].includes(o.enrolmentState) && !o.cancelledAt;
    const scholarship = sirahIsFullScholarship(o);
    const owes = sirahOwesMonth(o, month.start, now);
    return {
      ...o, active, scholarship, owes,
      access: active && canAccessSirah(o, now),
      grant: sirahGraceAccessActive(o, now),
      // As the "<month> paid" card: an active payer who does not owe.
      paid: active && !scholarship && !owes,
      left: sirahHasLeft(o, now),
      cancelled: o.enrolmentState === "CANCELLED" || !!o.cancelledAt,
    };
  });
  type Row = (typeof rows)[number];
  const count = (test: (r: Row) => boolean) => rows.filter(test).length;

  console.log("READ ONLY report. Sirah Overview counts, direct students.");
  console.log(`Billing month from ${cycleDateLabel(month.start)}. Run at ${now.toISOString()}.\n`);

  console.log("sirahOverviewCounts() returned:");
  console.log(JSON.stringify(counts, null, 2));
  line("activeOwing (activePaying - paidThisMonth)", activeOwing);

  const access = rows.filter((r) => r.access);
  const inAccess = (test: (r: Row) => boolean) => access.filter(test).length;
  const sum = counts.paidThisMonth + counts.scholarships + counts.pendingGraceThisMonth;
  const owingNoGrant = inAccess((r) => r.owes && !r.grant);
  const paidNoAccess = count((r) => r.paid && !r.access);
  const scholarshipNoAccess = count((r) => r.active && r.scholarship && !r.access);
  const graceNoAccess = count((r) => r.owes && r.grant && !r.access);

  console.log("\n1. withAccess vs (paidThisMonth + scholarships + pendingGraceThisMonth)");
  line("withAccess", counts.withAccess);
  line(`${counts.paidThisMonth} + ${counts.scholarships} + ${counts.pendingGraceThisMonth}`, sum);
  line("Difference", counts.withAccess - sum);
  console.log("  Where the difference comes from:");
  line("+ has access, owes the month, no pay-later grant", owingNoGrant, 4);
  line("- counted as paid, but no access", paidNoAccess, 4);
  line("- active scholarship, but no access", scholarshipNoAccess, 4);
  line("- owes with a pay-later grant, but not in withAccess", graceNoAccess, 4);
  line("= explained", owingNoGrant - paidNoAccess - scholarshipNoAccess - graceNoAccess, 4);

  console.log("\n2. Inside the withAccess set");
  line("withAccess (counted student by student)", access.length);
  line("Full scholarship", inAccess((r) => r.scholarship));
  line("Active pay-later grant (any, may overlap the others)", inAccess((r) => r.grant));
  line("of which owe the month", inAccess((r) => r.grant && r.owes), 4);
  line("Paid the month (as the paid card: does not owe)", inAccess((r) => r.paid));
  // The card counts every active payer who does not owe, so split out the ones
  // with a payment on record and a next due date after this month's.
  const onRecord = (r: Row) => r.paid && r.paidCount > 0 && !!r.nextBillingAt && r.nextBillingAt > month.start;
  line("payment on record, next due date after this month's", inAccess(onRecord), 4);
  line("payment on record, no next due date (such as annual)", inAccess((r) => r.paid && r.paidCount > 0 && !r.nextBillingAt), 4);
  line("no payment on record", inAccess((r) => r.paid && r.paidCount === 0), 4);
  line("Owes the month, no pay-later grant", owingNoGrant);

  const rest = counts.total - counts.withAccess - counts.left;
  const locked = rows.filter((r) => !r.access && !r.cancelled);
  console.log("\n3. total vs (withAccess + left + the rest)");
  line("total", counts.total);
  line("withAccess", counts.withAccess);
  line("left", counts.left);
  line("the rest (total - withAccess - left)", rest);
  line("neither withAccess nor cancelled (locked out)", locked.length, 4);
  line("cancelled, but not counted as left", count((r) => r.cancelled && !r.left && !r.access), 4);
  console.log("  The locked-out students:");
  line("enrolment active, access lapsed", locked.filter((r) => r.active).length, 4);
  line("not active, has paid before", locked.filter((r) => !r.active && r.paidCount > 0).length, 4);
  line("not active, never paid", locked.filter((r) => !r.active && r.paidCount === 0).length, 4);

  // The student-by-student figures must agree with the service, or the
  // breakdowns above do not describe its numbers.
  const checks: [string, number, number][] = [
    ["total", counts.total, rows.length],
    ["active", counts.active, count((r) => r.active)],
    ["scholarships", counts.scholarships, count((r) => r.active && r.scholarship)],
    ["paidThisMonth", counts.paidThisMonth, count((r) => r.paid)],
    ["activeOwing", activeOwing, count((r) => r.active && r.owes)],
    ["pendingThisMonth", counts.pendingThisMonth, count((r) => r.owes)],
    ["pendingGraceThisMonth", counts.pendingGraceThisMonth, count((r) => r.owes && r.grant)],
    ["withAccess", counts.withAccess, access.length],
    ["left", counts.left, count((r) => r.left)],
  ];
  const wrong = checks.filter(([, service, own]) => service !== own);
  console.log("\nService counts against the student-by-student counts:");
  if (!wrong.length) console.log("  All agree.");
  for (const [name, service, own] of wrong) console.log(`  MISMATCH ${name}: service ${service}, student by student ${own}`);
  console.log("\nNothing was changed.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
