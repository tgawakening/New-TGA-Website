/**
 * November 2026 joiners owe December: move the first renewal of manual
 * monthly orders that joined in November 2026 from 7 January 2027 to
 * 7 December 2026 (the corrected first-renewal rule; see
 * lib/sirah/december-due-fix.ts for who is and is not changed).
 *
 *   Read-only report (default):   npm run sirah:fix-december-due
 *   Write the FIX rows:           npm run sirah:fix-december-due -- --apply
 *   … without payment-due emails: npm run sirah:fix-december-due -- --apply --no-notify
 *   Report what a restore does:   npm run sirah:fix-december-due -- --restore
 *   Undo the fix:                 npm run sirah:fix-december-due -- --restore --apply
 *
 * Writes cycleFirstDueAt, programmeEnd, nextBillingAt and accessEndsAt only;
 * paidCount and paidMinor are never touched. Each write is guarded by the
 * order's revision and recorded as a FIRST_DUE_NEXT_MONTH_FIXED audit row
 * with the before and after values, which --restore puts back. Re-running is
 * safe: an order already moved reports as DONE.
 *
 * --no-notify: the payment-due (RENEWAL_DUE) email the maintenance sweep
 * would send for the new 7 December due date is recorded as SUPPRESSED for
 * each order this migration moves, so it is never queued or sent. Nothing
 * else about the sweep changes and no other student's notices are affected.
 * It also covers orders an earlier --apply already moved (found by this
 * migration's audit row) if the sweep has not queued their notice yet.
 *
 * After --apply, the next maintenance run marks each moved order UNPAID for
 * December (access through the 15th) and, without --no-notify, queues the
 * "payment due" notice.
 * Run inside the production service console; never copy production
 * credentials elsewhere.
 */
import "server-only";
import { prisma } from "../lib/prisma";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { cycleDateLabel } from "../lib/sirah/billing-cycle";
import { currentCycle } from "../lib/sirah/current-cycle";
import {
  FIX_ACTION,
  JOINED_BEFORE,
  JOINED_FROM,
  RESTORE_ACTION,
  dueFieldsFromJson,
  dueFieldsJson,
  planDecemberDue,
  stateAfterSweep,
  type DecemberDueOrder,
  type DecemberDuePlan,
} from "../lib/sirah/december-due-fix";
import { readStaffManagedSignals } from "../services/sirah-bespoke-signals.service";
import { DECEMBER_DUE_ACTOR as ACTOR, applyDecemberDueFix, suppressDueNotice } from "../services/sirah-december-due.service";
import { auditSirah } from "../services/sirah-registration.service";

const args = new Set(process.argv.slice(2));
for (const a of args) if (!["--apply", "--restore", "--no-notify"].includes(a)) throw Error(`Unknown option ${a}`);
const apply = args.has("--apply");
const restore = args.has("--restore");
const notify = !args.has("--no-notify");
if (restore && !notify) throw Error("--no-notify applies to the fix, not to --restore.");

const d = (v: Date | null | undefined) => (v ? cycleDateLabel(v) : "—");
/** accessEndsAt is the first instant without access; show the last day with it. */
const lastDay = (v: Date | null | undefined) => (v ? cycleDateLabel(new Date(v.getTime() - 1)) : "—");
const money = (minor: number, currency: string) => `${currency} ${(minor / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;

type Loaded = Awaited<ReturnType<typeof load>>[number];

async function load() {
  const orders = await prisma.sirahOrder.findMany({
    where: { course: { slug: SIRAH_SLUG }, plan: "MONTHLY", createdAt: { gte: JOINED_FROM, lt: JOINED_BEFORE } },
    include: {
      user: { select: { fullName: true } },
      paymentPlan: { select: { id: true } },
      ledgerPayments: { select: { amountMinor: true, currency: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return Promise.all(
    orders.map(async (o) => {
      const facts: DecemberDueOrder = {
        ...o,
        hasLedgerPlan: !!o.paymentPlan,
        ledgerTotalMinor: o.ledgerPayments.filter((p) => p.currency === o.currency).reduce((sum, p) => sum + p.amountMinor, 0),
        signals: await readStaffManagedSignals(prisma, o),
      };
      return { order: o, facts, plan: planDecemberDue(facts) };
    }),
  );
}

/** "Pay this month" as the student will see it once the sweep has run. */
function payThisMonth(row: Loaded, now: Date) {
  const { order, plan } = row;
  const dates = plan.after ?? plan.before;
  const swept = stateAfterSweep(order, dates, now);
  const cycle = { cycleBillingDay: order.cycleBillingDay, cycleGraceDay: order.cycleGraceDay, cycleFirstDueAt: dates.cycleFirstDueAt };
  const c = currentCycle(
    {
      id: order.id,
      plan: order.plan,
      method: order.method,
      paymentState: swept.paymentState,
      enrolmentState: order.enrolmentState,
      paidCount: order.paidCount,
      cancelled: !!order.cancelledAt,
      hasBillingProfile: !!order.providerSubscriptionId,
      hasTerms: order.terms !== null,
      amountMinor: order.amountMinor,
      currency: order.currency,
      nextDueAt: dates.nextBillingAt,
      accessEndsAt: swept.accessEndsAt,
      cycle,
    },
    now,
  );
  if (!c) return "nothing shown";
  if (c.state === "DUE")
    return `DUE ${c.month}: ${money(c.amountMinor, c.currency)} by receipt (${c.route}), access until ${lastDay(c.graceEndsAt ? new Date(c.graceEndsAt) : null)}`;
  if (c.state === "PAID") return `PAID for ${c.month}, next due ${d(c.nextDueAt ? new Date(c.nextDueAt) : null)}`;
  if (c.state === "PENDING_VERIFICATION") return `receipt in review for ${c.month}`;
  return c.state;
}

async function report(now: Date) {
  const rows = await load();
  console.log(`November 2026 monthly joiners: ${rows.length}. As of ${now.toISOString()}.`);
  console.log(apply ? "APPLYING." : "Read-only report (pass --apply to write).");
  console.log(notify ? "Payment-due emails: sent as usual by the sweep.\n" : "Payment-due emails: SUPPRESSED for the orders this migration moves (--no-notify).\n");
  for (const outcome of ["FIX", "DONE", "SKIP"] as DecemberDuePlan["outcome"][]) {
    const group = rows.filter((r) => r.plan.outcome === outcome);
    console.log(`== ${outcome}: ${group.length}`);
    for (const r of group) {
      const o = r.order;
      console.log(`- ${o.reference}  ${o.user.fullName}  [${o.method ?? "—"}, ${o.enrolmentState}/${o.paymentState}]  ${r.plan.reason}`);
      if (outcome === "SKIP") continue;
      console.log(
        `    joined ${d(o.createdAt)} | first due ${d(o.cycleFirstDueAt)} → ${d(r.plan.after?.cycleFirstDueAt ?? o.cycleFirstDueAt)}` +
          ` | paid count ${o.paidCount} | paid ${money(o.paidMinor, o.currency)} | ledger ${money(r.facts.ledgerTotalMinor, o.currency)} | agreed ${money(o.amountMinor, o.currency)}/month`,
      );
      if (r.plan.after)
        console.log(
          `    next billing ${d(o.nextBillingAt)} → ${d(r.plan.after.nextBillingAt)}` +
            ` | access until ${lastDay(o.accessEndsAt)} → ${lastDay(r.plan.after.accessEndsAt)}` +
            ` | programme end ${d(o.programmeEnd)} → ${d(r.plan.after.programmeEnd)}`,
        );
      console.log(`    pay this month: ${payThisMonth(r, now)}`);
    }
    console.log("");
  }
  if (!apply) return;

  let fixed = 0;
  let suppressed = 0;
  for (const r of rows) {
    const p = r.plan;
    if (p.outcome !== "FIX") continue;
    const result = await prisma.$transaction((tx) => applyDecemberDueFix(tx, r.order, p, { notify }));
    suppressed += result.noticesSuppressed;
    fixed++;
  }
  // Moved by an earlier --apply: suppress the notice too, unless the sweep has
  // already queued (or sent) it. Only orders this migration moved.
  if (!notify)
    for (const r of rows) {
      const o = r.order;
      if (r.plan.outcome !== "DONE" || !o.nextBillingAt) continue;
      const moved = await prisma.sirahAudit.findFirst({ where: { orderId: o.id, action: FIX_ACTION }, orderBy: { createdAt: "desc" }, select: { detail: true } });
      // Only the 7 December notice the fix created: once December is paid the
      // next due date moves on, and that later notice is never touched.
      const after = moved && dueFieldsFromJson((moved.detail as { after?: Record<string, unknown> }).after ?? {});
      if (!after || after.nextBillingAt?.getTime() !== o.nextBillingAt.getTime()) continue;
      const n = await prisma.$transaction((tx) => suppressDueNotice(tx, o.id, o.nextBillingAt!));
      console.log(`- ${o.reference}  moved earlier: ${n ? "payment-due email suppressed" : "payment-due email already queued or sent; nothing to suppress"}`);
      suppressed += n;
    }
  console.log(`Fixed ${fixed} order(s).${notify ? "" : ` Payment-due emails suppressed: ${suppressed}.`}`);
}

async function undo() {
  const audits = await prisma.sirahAudit.findMany({
    where: { action: { in: [FIX_ACTION, RESTORE_ACTION] }, order: { course: { slug: SIRAH_SLUG } } },
    include: { order: { include: { user: { select: { fullName: true } } } } },
    orderBy: { createdAt: "asc" },
  });
  // The latest audit per order decides: a fix not yet restored.
  const latest = new Map<string, (typeof audits)[number]>();
  for (const a of audits) latest.set(a.orderId, a);
  const pending = [...latest.values()].filter((a) => a.action === FIX_ACTION);
  console.log(`Fixed orders not yet restored: ${pending.length}. ${apply ? "RESTORING." : "Read-only (pass --apply to restore)."}\n`);

  let restored = 0;
  for (const a of pending) {
    const o = a.order;
    const detail = a.detail as Record<string, unknown>;
    const before = dueFieldsFromJson(detail.before as Record<string, unknown>);
    const after = dueFieldsFromJson(detail.after as Record<string, unknown>);
    const label = `- ${o.reference}  ${o.user.fullName}`;
    if (o.cycleFirstDueAt?.getTime() !== after.cycleFirstDueAt?.getTime()) {
      console.log(`${label}  KEEP: first due is now ${d(o.cycleFirstDueAt)}, not the fixed ${d(after.cycleFirstDueAt)}; check by hand.`);
      continue;
    }
    if (o.paidCount !== detail.paidCount) {
      console.log(`${label}  KEEP: a payment was counted since the fix (${String(detail.paidCount)} → ${o.paidCount}); December was paid, nothing to undo.`);
      continue;
    }
    if (!["PAID", "UNPAID"].includes(o.paymentState)) {
      console.log(`${label}  KEEP: payment state ${o.paymentState} (a December receipt may be in review); restore by hand.`);
      continue;
    }
    // The sweep may have made the order UNPAID (and paused it after the
    // grace day) because of the fix: put the state from before back too.
    const paymentState = o.paymentState === "UNPAID" && detail.paymentState === "PAID" ? "PAID" : o.paymentState;
    const enrolmentState = o.enrolmentState === "PENDING" && detail.enrolmentState === "ACTIVE" ? "ACTIVE" : o.enrolmentState;
    console.log(
      `${label}  RESTORE: first due ${d(o.cycleFirstDueAt)} → ${d(before.cycleFirstDueAt)}, next billing ${d(o.nextBillingAt)} → ${d(before.nextBillingAt)},` +
        ` access until ${lastDay(o.accessEndsAt)} → ${lastDay(before.accessEndsAt)}, ${o.enrolmentState}/${o.paymentState} → ${enrolmentState}/${paymentState}`,
    );
    if (!apply) continue;
    await prisma.$transaction(async (tx) => {
      const changed = await tx.sirahOrder.updateMany({
        where: { id: o.id, revision: o.revision },
        data: { ...before, paymentState, enrolmentState, revision: { increment: 1 } },
      });
      if (!changed.count) throw Error(`${o.reference} changed during the run; nothing restored for it. Re-run.`);
      await auditSirah(tx, o.id, ACTOR, RESTORE_ACTION, {
        fixAuditId: a.id,
        before: { ...dueFieldsJson(o), paymentState: o.paymentState, enrolmentState: o.enrolmentState },
        after: { ...dueFieldsJson(before), paymentState, enrolmentState },
      });
    });
    restored++;
  }
  if (apply) console.log(`\nRestored ${restored} order(s).`);
}

async function main() {
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");
  if (restore) await undo();
  else await report(new Date());
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
