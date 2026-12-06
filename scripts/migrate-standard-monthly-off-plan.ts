/* Move flat-agreed monthly students off their ledger plan so they pay their
 * agreed amount in the LMS (services/sirah-standard-plan-migration.service.ts).
 *
 *   npm run sirah:migrate-standard-monthly                  dry run: changes nothing
 *   npm run sirah:migrate-standard-monthly -- --apply       move the flat-agreed ones
 *   npm run sirah:migrate-standard-monthly -- --order <id>  limit to an order (repeatable)
 *   npm run sirah:migrate-standard-monthly -- --restore <id>  undo one order
 *
 * Staff-managed arrangements and anything that needs review are listed,
 * never changed. */
import { formatSirahMoney } from "../lib/sirah/catalog";
import { prisma } from "../lib/prisma";
import { migrateStandardMonthlyPlans, restoreStandardPlan, type StandardPlanMigrationRow } from "../services/sirah-standard-plan-migration.service";

function args(argv: string[]) {
  const orderIds: string[] = [];
  let apply = false;
  let restore: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--apply") apply = true;
    else if (argv[i] === "--order" && argv[i + 1]) orderIds.push(argv[++i]);
    else if (argv[i] === "--restore" && argv[i + 1]) restore = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (restore && (apply || orderIds.length)) throw new Error("--restore runs on its own.");
  return { apply, orderIds, restore };
}

const day = (value: string | null) => (value ? value.slice(0, 10) : "-");
const money = (totals: Record<string, number>) =>
  Object.entries(totals).map(([currency, minor]) => formatSirahMoney(minor, currency)).join(", ") || "0";
const amount = (minor: number | null, currency: string) => (minor === null ? "-" : formatSirahMoney(minor, currency));
const tally = (totals: Record<string, number>) => Object.entries(totals).map(([name, count]) => `${name} ${count}`).join(", ") || "none";

function line(row: StandardPlanMigrationRow) {
  const head =
    `${row.reference}  group ${row.group ?? "-"}  ${row.method ?? "no method"}  ${row.classification.toUpperCase()}` +
    `${row.reason ? ` (${row.reason})` : ""}${row.applied ? "  APPLIED" : ""}`;
  const agreed =
    `    agreed amount   ${amount(row.agreedMinor, row.currency)}${row.agreedSource ? ` (from the ${row.agreedSource})` : ""}; ` +
    `last payment ${amount(row.lastPaymentMinor, row.currency)}`;
  if (!row.after) return [head, agreed].join("\n");
  const b = row.before, a = row.after;
  return [
    head,
    agreed,
    `    order amount    ${amount(b.amountMinor, row.currency)} -> ${amount(a.amountMinor, row.currency)}`,
    `    paidCount       ${b.paidCount} -> ${a.paidCount}   (${row.catchUpPayments} recorded month(s) counted)`,
    `    nextBillingAt   ${day(b.nextBillingAt)} -> ${day(a.nextBillingAt)}   (the card's due date)`,
    `    cycleFirstDueAt ${day(b.cycleFirstDueAt)} -> ${day(a.cycleFirstDueAt)}`,
    `    accessEndsAt    ${day(b.accessEndsAt)} -> ${day(a.accessEndsAt)}`,
    `    revenue         received ${money(row.revenue!.before.received)} -> ${money(row.revenue!.after.received)}; ` +
      `to review ${money(row.revenue!.before.ambiguous)} -> ${money(row.revenue!.after.ambiguous)}`,
  ].join("\n");
}

async function main() {
  const options = args(process.argv.slice(2));
  if (options.restore) {
    await restoreStandardPlan(options.restore);
    console.log(`Restored the ledger plan of ${options.restore}.`);
    return;
  }
  const result = await migrateStandardMonthlyPlans({ apply: options.apply, orderIds: options.orderIds.length ? options.orderIds : undefined });
  console.log(options.apply ? "APPLY: flat-agreed students are moved off their plan.\n" : "DRY RUN: nothing is changed.\n");
  for (const row of result.rows) console.log(line(row));
  const c = result.counts;
  console.log(`\nflat agreed ${c.flat}, staff-managed ${c.staffManaged}, needs review ${c.needsReview}, skipped ${c.skipped}${options.apply ? `, applied ${c.applied}` : ""}`);
  console.log(`flat agreed by group: ${tally(result.flatByGroup)}`);
  console.log(`flat agreed by method: ${tally(result.flatByMethod)}`);
  console.log(`all orders by method: ${tally(result.byMethod)}`);
  console.log(`agreed monthly amounts (flat): ${money(result.agreedPerCurrency)}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
