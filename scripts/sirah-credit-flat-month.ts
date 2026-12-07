/* Credit one received month for an agreed monthly student with no ledger plan,
 * exactly as the admin "Credit received monthly payment" box and an in-app
 * receipt approval do (services/sirah-monthly-credit.service.ts): one RENEWAL
 * event at the agreed amount, paid count + 1, next billing and access one
 * cycle on, no ledger row. One reference credits once.
 *
 *   npm run sirah:credit-flat-month -- --order <SIRAH reference or id> --reference <txn ref> --date YYYY-MM-DD
 *     [--via JAZZCASH|BANK|EASYPAISA|CASH|OTHER] [--note "text"] [--expect-next YYYY-MM-DD] [--apply]
 *
 * Without --apply it prints what would change and writes nothing.
 * --expect-next refuses to apply unless the new next billing date is that day. */
import { prisma } from "../lib/prisma";
import { formatSirahMoney } from "../lib/sirah/catalog";
import { creditMonthlyPayment, previewMonthlyCredit, type MonthlyCreditState } from "../services/sirah-monthly-credit.service";
import { manualPaymentEventId } from "../lib/sirah/manual-payment-id";
import { MANUAL_MONTHLY_METHODS } from "../lib/sirah/standard-monthly";

const ACTOR = "script:sirah-credit-flat-month";

function args(argv: string[]) {
  const out: Record<string, string> = {};
  let apply = false;
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === "--apply") apply = true;
    else if (["--order", "--reference", "--date", "--via", "--note", "--expect-next"].includes(key) && argv[i + 1] !== undefined) out[key.slice(2)] = argv[++i];
    else throw new Error(`Unknown or incomplete argument: ${key}`);
  }
  for (const required of ["order", "reference", "date"]) if (!out[required]) throw new Error(`--${required} is required.`);
  return { apply, ...out } as { apply: boolean; order: string; reference: string; date: string; via?: string; note?: string; "expect-next"?: string };
}

const day = (value: string | null) => (value ? value.slice(0, 10) : "-");
function show(label: string, s: MonthlyCreditState, currency: string) {
  console.log(`  ${label.padEnd(7)} paidCount ${s.paidCount}   paid ${formatSirahMoney(s.paidMinor, currency)}   nextBillingAt ${day(s.nextBillingAt)}   accessEndsAt ${s.accessEndsAt ?? "-"}`);
}

async function main() {
  const options = args(process.argv.slice(2));
  const reference = options.reference.trim();
  const found = await prisma.sirahOrder.findFirst({ where: { OR: [{ id: options.order }, { reference: options.order }] }, select: { id: true } });
  if (!found) throw new Error(`No registration matches ${options.order}.`);
  const preview = await previewMonthlyCredit(found.id);
  const events = await prisma.sirahPaymentEvent.findMany({ where: { orderId: found.id }, orderBy: { createdAt: "asc" }, select: { kind: true, amountMinor: true, currency: true, createdAt: true } });
  const ledgerRows = await prisma.sirahLedgerPayment.count({ where: { orderId: found.id } });
  const used = await prisma.sirahPaymentEvent.findFirst({ where: { id: { in: MANUAL_MONTHLY_METHODS.map((m) => manualPaymentEventId(m, reference)) } }, select: { orderId: true } });

  console.log(`${preview.reference}  ${preview.method ?? "no method"}  agreed ${formatSirahMoney(preview.agreedMinor, preview.currency)} a month`);
  console.log(`  payment events: ${events.map((e) => `${e.kind} ${formatSirahMoney(e.amountMinor, e.currency)} ${e.createdAt.toISOString().slice(0, 10)}`).join("; ") || "none"}`);
  console.log(`  ledger rows: ${ledgerRows} (unchanged by this credit)`);
  console.log(`  credit: ${formatSirahMoney(preview.agreedMinor, preview.currency)} RENEWAL dated ${options.date}, reference ${reference}${options.via ? `, received via ${options.via}` : ""}`);
  show("before", preview.before, preview.currency);
  if (used) { console.log(`  REFUSED: reference ${reference} is already recorded${used.orderId === found.id ? " on this registration (already credited)" : " on another registration"}. Nothing changed.`); process.exitCode = 1; return; }
  if (preview.blocker || !preview.after) { console.log(`  REFUSED: ${preview.blocker}`); process.exitCode = 1; return; }
  show("after", preview.after, preview.currency);
  console.log(`  revenue: +${formatSirahMoney(preview.agreedMinor, preview.currency)} once (one payment event, no ledger row)`);
  const expected = options["expect-next"];
  if (expected && day(preview.after.nextBillingAt) !== expected) {
    console.log(`  REFUSED: the new next billing date would be ${day(preview.after.nextBillingAt)}, not ${expected}. Nothing changed.`);
    process.exitCode = 1;
    return;
  }
  if (!options.apply) { console.log("Dry run: nothing written. Add --apply to credit this month."); return; }
  const result = await creditMonthlyPayment({ orderId: found.id, reference, receivedDate: options.date, receivedVia: options.via, note: options.note ?? null }, ACTOR);
  show("applied", result.after, result.currency);
  console.log(`  event ${result.eventId}`);
}

main()
  .catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
