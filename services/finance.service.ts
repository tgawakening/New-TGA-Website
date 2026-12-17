import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SIRAH_BATCH, SIRAH_SLUG } from "@/lib/sirah/catalog";
import { karachiMonth, reportPeriod } from "@/lib/sirah/course-revenue-period";
import { registerFeeStatus } from "@/lib/sirah/register-sheet-rows";
import {
  ANNUAL_RECOGNITION_MONTHS,
  DEFAULT_FX_RATES,
  financeAccount,
  financeMonthTotals,
  pendingExpected,
  shiftMonth,
  teacherSplit,
  toGbpPence,
  type FinancePayment,
  type FinanceRefund,
  type FxRates,
} from "@/lib/sirah/finance";
import { outstandingAdvances, resolveSharePercent } from "@/lib/lms/teacher-earnings";
import { sirahAdminOrderWhere } from "./sirah-admin.service";
import { teacherAdvanceHistory } from "./teacher-advances.service";

/* Read-only finance reporting for the admin Finance page. Reads payment
 * events and orders; writes nothing. The rules are in lib/sirah/finance.ts. */

/** Orders that count for finance: the Sīrah course, never a test, excluded (test / junk) or archived record. */
const FINANCE_ORDER_WHERE = {
  isTest: false,
  excludedAt: null,
  archivedAt: null,
  course: { slug: SIRAH_SLUG },
} satisfies Prisma.SirahOrderWhereInput;

/** Units per GBP 1 from FxRate. Before the migration has run, the seeded defaults. */
export async function financeRates(): Promise<FxRates> {
  try {
    const rows = await prisma.fxRate.findMany({ select: { currency: true, perGbp: true } });
    if (!rows.length) return { ...DEFAULT_FX_RATES };
    return Object.fromEntries(rows.map(row => [row.currency, Number(row.perGbp.toString())]));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021") return { ...DEFAULT_FX_RATES };
    throw error;
  }
}

/** A month key ("2026-11") within range, else the current Asia/Karachi month. "All time" is not a finance period. */
export function financePeriod(value: string | undefined, now = new Date()) {
  return reportPeriod(value === "all" ? undefined : value, now);
}

/**
 * One month's cash received, recognised revenue, refunds and advance held,
 * per account and currency and in GBP. Payments from the 11 months before
 * are read too, because an annual payment is still being earned for 12 months.
 * A refund is dated by its verification (REFUND_VERIFIED audit), else by the
 * refund event itself; a manual refund counts once SENT, in the month of its
 * date. A referral partner's PAID remittance counts in the month it is for.
 */
export async function financeMonthReport(month: string | undefined, now = new Date()) {
  const period = financePeriod(month, now);
  const first = reportPeriod(shiftMonth(period.key, -(ANNUAL_RECOGNITION_MONTHS - 1)), now);
  const end = period.end!;
  const dayStart = new Date(`${period.key}-01T00:00:00.000Z`), dayEnd = new Date(`${shiftMonth(period.key, 1)}-01T00:00:00.000Z`);
  const [rates, events, refunds, manualRefunds, remittances, upcoming] = await Promise.all([
    financeRates(),
    prisma.sirahPaymentEvent.findMany({
      where: { kind: { in: ["FIRST", "RENEWAL"] }, createdAt: { gte: first.start ?? undefined, lt: end }, order: FINANCE_ORDER_WHERE },
      select: { provider: true, amountMinor: true, currency: true, createdAt: true, order: { select: { plan: true, method: true } } },
    }),
    prisma.sirahPaymentEvent.findMany({
      where: { kind: "REFUND", createdAt: { lt: end }, order: FINANCE_ORDER_WHERE },
      select: { id: true, provider: true, amountMinor: true, currency: true, createdAt: true, order: { select: { method: true, audits: { where: { action: "REFUND_VERIFIED" }, select: { detail: true, createdAt: true } } } } },
    }),
    // Manual refunds dated in this month: SENT ones are deducted, PENDING ones are listed only.
    prisma.manualRefund.findMany({ where: { occurredOn: { gte: dayStart, lt: dayEnd } }, orderBy: [{ occurredOn: "asc" }, { createdAt: "asc" }] }),
    prisma.partnerRemittance.findMany({ where: { periodMonth: period.key }, orderBy: { createdAt: "asc" } }),
    prisma.partnerRemittance.findMany({ where: { status: "UPCOMING", NOT: { periodMonth: period.key } }, orderBy: [{ periodMonth: "asc" }, { createdAt: "asc" }] }),
  ]);
  const payments: FinancePayment[] = events.map(event => ({
    account: financeAccount(event.provider || event.order.method),
    currency: event.currency,
    amountMinor: event.amountMinor,
    month: karachiMonth(event.createdAt),
    annual: event.order.plan === "ANNUAL",
  }));
  const refundRows: FinanceRefund[] = refunds.map(event => {
    const audit = event.order.audits.find(item => item.detail && typeof item.detail === "object" && !Array.isArray(item.detail) && (item.detail as { refundId?: unknown }).refundId === event.id);
    return { account: financeAccount(event.provider || event.order.method), currency: event.currency, amountMinor: event.amountMinor, month: karachiMonth(audit?.createdAt ?? event.createdAt) };
  });
  for (const refund of manualRefunds)
    if (refund.status === "SENT") refundRows.push({ account: refund.account, currency: refund.currency, amountMinor: refund.amountMinor, month: period.key });
  for (const remittance of remittances)
    if (remittance.status === "PAID") payments.push({ account: "PARTNER", currency: remittance.currency, amountMinor: remittance.amountMinor, month: period.key, annual: false });
  return {
    period,
    rates,
    ...financeMonthTotals(period.key, payments, refundRows, rates),
    records: { manualRefunds, remittances, upcomingRemittances: upcoming },
  };
}

export type FinanceMonthReport = Awaited<ReturnType<typeof financeMonthReport>>;

/**
 * Pending vs Expected, now: each current-batch direct student's fee status,
 * worked out exactly as on the management register sheet (column M), with
 * test orders left out. The fee is the monthly plan instalment when the
 * student has a payment plan, else the order amount.
 */
export async function financePendingExpected(now = new Date()) {
  const { where } = await sirahAdminOrderWhere(new URLSearchParams({ batch: SIRAH_BATCH, partner: "direct" }));
  const [rates, orders] = await Promise.all([
    financeRates(),
    prisma.sirahOrder.findMany({
      where: { AND: [where, { isTest: false }] },
      select: {
        createdAt: true, countryName: true, phoneE164: true, plan: true, method: true, currency: true, amountMinor: true,
        paidMinor: true, refundedMinor: true, paidCount: true, pricingVersion: true, paymentState: true, enrolmentState: true,
        nextBillingAt: true, graceAccessUntil: true, graceAccessReason: true,
        user: { select: { fullName: true, email: true } },
        events: { where: { kind: "REFUND_PENDING" }, select: { kind: true, amountMinor: true } },
        paymentPlan: { select: { monthlyMinor: true } },
      },
    }),
  ]);
  const rows = orders.map(order => ({
    name: order.user.fullName,
    method: order.method,
    currency: order.currency,
    feeMinor: order.paymentPlan?.monthlyMinor ?? order.amountMinor,
    status: registerFeeStatus({ ...order, hasMonthlyPlan: Boolean(order.paymentPlan) }, now),
  }));
  return pendingExpected(rows, rates);
}

export type FinancePendingExpected = Awaited<ReturnType<typeof financePendingExpected>>;

/* ---------- Expenses and the teacher split ---------- */

/** The month's expenses (e.g. tools, staff), oldest first. */
export async function financeExpenses(month: string) {
  return prisma.expense.findMany({ where: { periodMonth: month }, orderBy: { createdAt: "asc" } });
}

/** Minor amounts per currency to one pence total; currencies without a rate are named. */
function sumGbp(items: { currency: string; amountMinor: number }[], rates: FxRates, unconverted: Set<string>) {
  let total = 0;
  for (const item of items) {
    const pence = toGbpPence(item.amountMinor, item.currency, rates);
    if (pence === null) unconverted.add(item.currency); else total += pence;
  }
  return total;
}

/**
 * One teacher's split of a month (lib/sirah/finance.ts teacherSplit), from
 * the SAME recognised revenue in GBP as the admin Finance page
 * (financeMonthReport), less the month's expenses, at the host's agreed
 * share, with their outstanding advance (TeacherAdvance, every currency
 * converted to GBP) recovered from it. For the admin page: it carries
 * expenses and the other share. Teachers get teacherOwnShare instead.
 */
export async function financeTeacherSplit(month: string | undefined, host: { id: string; percent: number }, now = new Date()) {
  const report = await financeMonthReport(month, now);
  const [expenses, history] = await Promise.all([financeExpenses(report.period.key), teacherAdvanceHistory([host.id])]);
  const unconverted = new Set(report.unconverted);
  const expensesGbp = sumGbp(expenses, report.rates, unconverted);
  const outstandingAdvanceGbp = sumGbp(outstandingAdvances(history), report.rates, unconverted);
  return {
    period: report.period,
    expenses,
    unconverted: [...unconverted].sort(),
    ...teacherSplit({ recognisedGbp: report.gbp.recognised, expensesGbp, percent: host.percent, outstandingAdvanceGbp }),
  };
}

export type FinanceTeacherSplit = Awaited<ReturnType<typeof financeTeacherSplit>>;

/**
 * What the teacher's own Earnings page may show: their percent, their share,
 * the advance recovered from it, the advance still outstanding and what is
 * payable. Never recognised revenue, accounts, partner money, refunds,
 * expenses or the other share.
 */
export async function teacherOwnShare(month: string | undefined, host: { id: string; percent: number }, now = new Date()) {
  const split = await financeTeacherSplit(month, host, now);
  return {
    period: split.period,
    percent: split.percent,
    shareGbp: split.shareGbp,
    advanceAppliedGbp: split.advanceAppliedGbp,
    advanceRemainingGbp: split.advanceRemainingGbp,
    payableGbp: split.payableGbp,
  };
}

/** Active Zoom hosts marked as revenue partners, with their agreed share, for the admin split. */
export async function financeRevenuePartners() {
  const hosts = await prisma.zoomHost.findMany({ where: { active: true, revenuePartner: true }, select: { id: true, email: true, revenueSharePercent: true }, orderBy: { email: "asc" } });
  return hosts.map(host => ({ id: host.id, email: host.email, percent: resolveSharePercent(host.revenueSharePercent) }));
}
