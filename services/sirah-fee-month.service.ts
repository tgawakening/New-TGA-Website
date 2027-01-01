import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { minorToDecimal } from "@/lib/sirah/catalog";
import { cycleDateLabel } from "@/lib/sirah/billing-cycle";
import {
  sirahMethodLabel,
  sumSirahFeeMonth,
  type SirahFeeMonthOrder,
} from "@/lib/sirah/payment-totals";
import { matchesPartnerFilter } from "@/lib/sirah/partners";
import { currentSirahBillingMonth } from "./sirah-cohort.service";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { sirahBillingMonthSets } from "./sirah-group.service";
import { sirahOwedMonths, sirahPlanPaidIds, sirahPlanPaidTo } from "./sirah-paid-through.service";
import { sirahCsvCell } from "./sirah-admin.service";

/**
 * READ-ONLY fee-month revenue for the Sīrah Overview: revenue is attributed
 * to the billing month the fee is FOR, not the date the money arrived. A
 * December fee paid on 30 November, or a Stripe December charge on the 17th,
 * is December revenue.
 *
 * - Paid: exactly the students counted in "Paid <month>"; each contributes
 *   their monthly fee (order.amountMinor, order.currency).
 * - Pending: exactly the students counted in "<month> pending"; their fees
 *   are shown as outstanding.
 * - Refunds: the ledger has no fee-month on a refund, so a refund recorded
 *   (REFUND or REFUND_PENDING) during this billing month is netted off that
 *   student's contribution, capped at their fee.
 * - Partners: order.partnerCode splits what was collected into direct and
 *   each referral partner (lib/sirah/partners.ts). It never changes who is in
 *   the paid or pending set.
 */
export async function sirahFeeMonthRows(now = new Date(), scope?: { cohorts: string[] }) {
  const window = await currentSirahBillingMonth(now);
  const students = { course: { slug: SIRAH_SLUG } };
  const [owed, paidTo] = await Promise.all([sirahOwedMonths(students, window.start, now), sirahPlanPaidTo(students, window.start, now)]);
  const sets = sirahBillingMonthSets(window.start, "all", [...owed.keys()], sirahPlanPaidIds(paidTo, window.start));
  // Optional cohort filter (order.batchCode) for a teacher's own cohorts. Filtering only.
  const cohortWhere = scope ? { batchCode: { in: scope.cohorts } } : {};
  const select = {
    id: true,
    reference: true,
    currency: true,
    method: true,
    amountMinor: true,
    nextBillingAt: true,
    partnerCode: true,
    countryName: true,
    user: { select: { fullName: true, email: true } },
    events: {
      where: {
        kind: { in: ["REFUND", "REFUND_PENDING"] as string[] },
        createdAt: { gte: window.start, lt: window.end },
      },
      select: { amountMinor: true },
    },
  } satisfies Prisma.SirahOrderSelect;
  const [paid, paidOnPlan, pending] = await Promise.all([
    prisma.sirahOrder.findMany({ where: { ...sets.paid, ...cohortWhere }, select, orderBy: { reference: "asc" } }),
    prisma.sirahOrder.findMany({ where: { ...sets.paidOnPlan, ...cohortWhere }, select, orderBy: { reference: "asc" } }),
    prisma.sirahOrder.findMany({ where: { ...sets.pending, ...cohortWhere }, select, orderBy: { reference: "asc" } }),
  ]);
  const rows = [
    ...[...paid, ...paidOnPlan].map((order) => ({ order, paid: true })),
    ...pending.map((order) => ({ order, paid: false })),
  ].map(({ order, paid: isPaid }) => ({
    order,
    line: {
      orderId: order.id,
      currency: order.currency,
      method: order.method,
      feeMinor: order.amountMinor,
      paid: isPaid,
      refundMinor: isPaid ? order.events.reduce((sum, event) => sum + event.amountMinor, 0) : 0,
      partnerCode: order.partnerCode,
    } satisfies SirahFeeMonthOrder,
  }));
  return { window, rows };
}

/** "2026-12": the billing month's start as a Pakistan-time year-month. */
export const sirahBillingMonthKey = (start: Date) =>
  new Date(start.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 7);

/** `partnerFilter`: a value from parsePartnerFilter ("all" by default).
 * `scope.cohorts`: only orders in these cohorts (a teacher's own). */
export async function sirahFeeMonthTotals(now = new Date(), partnerFilter = "all", scope?: { cohorts: string[] }) {
  const { window, rows } = await sirahFeeMonthRows(now, scope);
  return {
    monthName: window.monthName,
    start: window.start,
    end: window.end,
    currencies: sumSirahFeeMonth(
      rows.map((row) => row.line).filter((line) => matchesPartnerFilter(line.partnerCode, partnerFilter)),
    ),
  };
}

/** One line per TGA (direct, no partnerCode) student in the month's paid and
 * pending sets, matching the Overview card. Referral-partner students are
 * exported from the Partners page. Amounts are plain decimals in the
 * student's own currency. */
export async function sirahFeeMonthCsv(now = new Date()) {
  const { window, rows: allRows } = await sirahFeeMonthRows(now);
  const rows = allRows.filter(({ line }) => matchesPartnerFilter(line.partnerCode, "direct"));
  const csv = [
    [
      "Billing month",
      "Reference",
      "Customer name",
      "Email",
      "Country",
      "Payment method",
      "Currency",
      "Monthly fee",
      "Refunded this month",
      "Collected",
      "Outstanding",
      "Status",
      "Next billing date (Pakistan)",
    ].join(","),
    ...rows.map(({ order, line }) => {
      const refund = line.paid ? Math.min(Math.max(0, line.feeMinor), line.refundMinor) : 0;
      const money = (minor: number) => minorToDecimal(minor, line.currency);
      return [
        window.monthName,
        order.reference,
        order.user.fullName,
        order.user.email,
        order.countryName,
        sirahMethodLabel(line.method || "NOT_RECORDED"),
        line.currency,
        money(line.feeMinor),
        money(refund),
        money(line.paid ? line.feeMinor - refund : 0),
        money(line.paid ? 0 : line.feeMinor),
        line.paid ? "Paid" : "Pending",
        order.nextBillingAt ? cycleDateLabel(order.nextBillingAt) : "",
      ]
        .map(sirahCsvCell)
        .join(",");
    }),
  ].join("\r\n");
  return { csv, filename: `sirah-fee-month-${sirahBillingMonthKey(window.start)}.csv` };
}
