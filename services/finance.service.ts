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
  type FinancePayment,
  type FinanceRefund,
  type FxRates,
} from "@/lib/sirah/finance";
import { sirahAdminOrderWhere } from "./sirah-admin.service";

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
 * refund event itself.
 */
export async function financeMonthReport(month: string | undefined, now = new Date()) {
  const period = financePeriod(month, now);
  const first = reportPeriod(shiftMonth(period.key, -(ANNUAL_RECOGNITION_MONTHS - 1)), now);
  const end = period.end!;
  const [rates, events, refunds] = await Promise.all([
    financeRates(),
    prisma.sirahPaymentEvent.findMany({
      where: { kind: { in: ["FIRST", "RENEWAL"] }, createdAt: { gte: first.start ?? undefined, lt: end }, order: FINANCE_ORDER_WHERE },
      select: { provider: true, amountMinor: true, currency: true, createdAt: true, order: { select: { plan: true, method: true } } },
    }),
    prisma.sirahPaymentEvent.findMany({
      where: { kind: "REFUND", createdAt: { lt: end }, order: FINANCE_ORDER_WHERE },
      select: { id: true, provider: true, amountMinor: true, currency: true, createdAt: true, order: { select: { method: true, audits: { where: { action: "REFUND_VERIFIED" }, select: { detail: true, createdAt: true } } } } },
    }),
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
  return { period, rates, ...financeMonthTotals(period.key, payments, refundRows, rates) };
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
