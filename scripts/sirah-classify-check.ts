/**
 * READ ONLY. Prints the fields that decide a student's Overview card, and the
 * card they get, for each name given. There is no option that writes. Run
 * inside the production service console:
 *
 *   npm run sirah:classify-check -- "Full Name" "Another Name"
 *
 * Names are matched as part of the full name, so a first name works too.
 */
import "server-only";
import { prisma } from "../lib/prisma";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { sirahClosedStatus, sirahIsClosed } from "../lib/sirah/left-students";
import { currentSirahBillingMonth } from "../services/sirah-cohort.service";
import { sirahStanding } from "../services/sirah-group.service";
import { sirahOwedMonths, sirahPlanPaidTo } from "../services/sirah-paid-through.service";

const CARDS = { PAID: "Active (paid)", SCHOLARSHIP: "Active (scholarship)", PAY_LATER: "Active (pay-later)", DUE: "Active (due)", PENDING: "Pending", LEFT: "Left", CHECK: "To check (no access, nothing owed)" };
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

async function main() {
  const names = process.argv.slice(2);
  if (!names.length) throw Error("Give one or more names.");
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");
  const now = new Date();
  const { start } = await currentSirahBillingMonth(now);
  for (const name of names) {
    const orders = await prisma.sirahOrder.findMany({
      where: { course: { slug: SIRAH_SLUG }, user: { fullName: { contains: name } } },
      include: { user: { select: { fullName: true } } },
    });
    const owed = await sirahOwedMonths({ id: { in: orders.map((o) => o.id) } }, start, now);
    const paidTo = await sirahPlanPaidTo({ id: { in: orders.map((o) => o.id) } }, start, now);
    if (!orders.length) console.log(`\n${name}: no match`);
    for (const o of orders) {
      console.log(`\n${o.user.fullName} (${o.reference})${o.excludedAt || o.archivedAt ? " [excluded or archived: not counted]" : ""}`);
      console.log(`  card: ${CARDS[await sirahStanding({ ...o, owedMonth: owed.get(o.id) ?? null, planPaidTo: paidTo.get(o.id) ?? null }, start, now)]}${sirahIsClosed(o) ? `, reason ${sirahClosedStatus(o)}` : ""}`);
      console.log(" ", JSON.stringify({
        leftType: o.leftType, leftReason: o.leftReason, cancelledAt: day(o.cancelledAt), enrolmentState: o.enrolmentState,
        paymentState: o.paymentState, method: o.method, accessEndsAt: day(o.accessEndsAt), paidCount: o.paidCount,
      }));
    }
  }
  console.log("\nNothing was changed.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
