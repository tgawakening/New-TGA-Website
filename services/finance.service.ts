import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SIRAH_BATCH, SIRAH_SLUG } from "@/lib/sirah/catalog";
import { reportPeriod } from "@/lib/sirah/course-revenue-period";
import { REGISTER_AWAITING_FIRST_PAYMENT, registerFeeStatus } from "@/lib/sirah/register-sheet-rows";
import {
  DEFAULT_FX_RATES,
  financeAccount,
  feeStatusBucket,
  financeMonthTotals,
  monthNumber,
  monthOwed,
  cyclePaid,
  paidCycles,
  partnerShareDue,
  pendingExpected,
  shiftMonth,
  teacherSplitSeries,
  toGbpPence,
  type FinanceAccount,
  type FinancePayment,
  type FinanceRefund,
  type FxRates,
} from "@/lib/sirah/finance";
import { resolveSharePercent } from "@/lib/lms/teacher-earnings";
import { sirahAdminOrderWhere } from "./sirah-admin.service";
import { teacherAdvanceHistory } from "./teacher-advances.service";
import { publicSirahCohort } from "./sirah-cohort.service";
import { sirahPartnerReports } from "./sirah-partners.service";
import { partnerCurrencySplit } from "@/lib/sirah/payment-totals";
import { billingMonthKey, billingMonthKeyOfDay, billingMonthWindowOf, type BillingCycle } from "@/lib/sirah/billing-cycle";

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

/** The cohort's billing cycle (billing day 7 by default), as the Overview page reads it (currentSirahBillingMonth). */
async function financeCycle(): Promise<BillingCycle> {
  const { billingDay, graceDay } = await publicSirahCohort();
  return { billingDay, graceDay };
}

/**
 * A finance month is the billing month (lib/sirah/billing-cycle.ts
 * billingMonthWindow), the same month as billing and the Overview page:
 * "December 2026" runs from 00:00 on 7 Dec to 00:00 on 7 Jan, Pakistan time,
 * on the 7th. A month key ("2026-11") up to the current billing month, else
 * the current one. "All time" is not a finance period. The label is the
 * month's name, as before.
 */
export async function financePeriod(value: string | undefined, now = new Date()) {
  const cycle = await financeCycle();
  const current = billingMonthKey(now, cycle);
  const key = value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= "1900-01" && value <= current ? value : current;
  const { start, end } = billingMonthWindowOf(key, cycle);
  return { key, label: reportPeriod(key, now).label, start, end, current, cycle };
}

/** The billing month of a date stored without a time (@db.Date, e.g. a manual refund's date). */
const billingMonthOfDate = (day: Date, cycle: BillingCycle) => billingMonthKeyOfDay(day.toISOString().slice(0, 10), cycle);

/**
 * Every money movement the finance rules count, up to `end`, read once: FIRST
 * and RENEWAL payment events in the billing month (7th to 6th) they were
 * made in (annual ones are spread by the rules), PAID partner remittances in
 * the month they are for, system refunds in the billing month of their
 * verification (REFUND_VERIFIED audit, else the refund event) and manual
 * refunds once SENT, in the billing month of their date.
 * Shared by the month report and the teacher split so they cannot diverge.
 */
async function financeLedger(end: Date, cycle: BillingCycle) {
  const endMonth = billingMonthKey(new Date(end.getTime() - 1), cycle);
  const [rates, events, refunds, manualRefunds, remittances] = await Promise.all([
    financeRates(),
    prisma.sirahPaymentEvent.findMany({
      where: { kind: { in: ["FIRST", "RENEWAL"] }, createdAt: { lt: end }, order: FINANCE_ORDER_WHERE },
      select: { provider: true, amountMinor: true, currency: true, createdAt: true, order: { select: { plan: true, method: true } } },
    }),
    prisma.sirahPaymentEvent.findMany({
      where: { kind: "REFUND", createdAt: { lt: end }, order: FINANCE_ORDER_WHERE },
      select: { id: true, provider: true, amountMinor: true, currency: true, createdAt: true, order: { select: { method: true, audits: { where: { action: "REFUND_VERIFIED" }, select: { detail: true, createdAt: true } } } } },
    }),
    prisma.manualRefund.findMany({ where: { status: "SENT" }, select: { account: true, currency: true, amountMinor: true, occurredOn: true } }),
    prisma.partnerRemittance.findMany({ where: { status: "PAID" }, select: { currency: true, amountMinor: true, periodMonth: true } }),
  ]);
  const payments: FinancePayment[] = events.map(event => ({
    account: financeAccount(event.provider || event.order.method),
    currency: event.currency,
    amountMinor: event.amountMinor,
    month: billingMonthKey(event.createdAt, cycle),
    annual: event.order.plan === "ANNUAL",
  }));
  for (const remittance of remittances)
    payments.push({ account: "PARTNER", currency: remittance.currency, amountMinor: remittance.amountMinor, month: remittance.periodMonth, annual: false });
  const refundRows: FinanceRefund[] = refunds.map(event => {
    const audit = event.order.audits.find(item => item.detail && typeof item.detail === "object" && !Array.isArray(item.detail) && (item.detail as { refundId?: unknown }).refundId === event.id);
    return { account: financeAccount(event.provider || event.order.method), currency: event.currency, amountMinor: event.amountMinor, month: billingMonthKey(audit?.createdAt ?? event.createdAt, cycle) };
  });
  for (const refund of manualRefunds)
    refundRows.push({ account: refund.account, currency: refund.currency, amountMinor: refund.amountMinor, month: billingMonthOfDate(refund.occurredOn, cycle) });
  const inRange = (month: string) => monthNumber(month) <= monthNumber(endMonth);
  return { rates, payments: payments.filter(item => inRange(item.month)), refunds: refundRows.filter(item => inRange(item.month)) };
}

/**
 * One month's cash received, recognised revenue, refunds and advance held,
 * per account and currency and in GBP (rules: lib/sirah/finance.ts), plus
 * that month's manual refunds and partner remittances for the record lists.
 */
export async function financeMonthReport(month: string | undefined, now = new Date()) {
  const period = await financePeriod(month, now);
  // Manual refund dates are calendar days: the billing month's days, the 7th up to (not including) the next 7th.
  const day = String(period.cycle.billingDay).padStart(2, "0");
  const dayStart = new Date(`${period.key}-${day}T00:00:00.000Z`), dayEnd = new Date(`${shiftMonth(period.key, 1)}-${day}T00:00:00.000Z`);
  const [ledger, manualRefunds, remittances, upcoming] = await Promise.all([
    financeLedger(period.end, period.cycle),
    // Manual refunds dated in this billing month: SENT ones are deducted, PENDING ones are listed only.
    prisma.manualRefund.findMany({ where: { occurredOn: { gte: dayStart, lt: dayEnd } }, orderBy: [{ occurredOn: "asc" }, { createdAt: "asc" }] }),
    prisma.partnerRemittance.findMany({ where: { periodMonth: period.key }, orderBy: { createdAt: "asc" } }),
    prisma.partnerRemittance.findMany({ where: { status: "UPCOMING", NOT: { periodMonth: period.key } }, orderBy: [{ periodMonth: "asc" }, { createdAt: "asc" }] }),
  ]);
  return {
    period,
    rates: ledger.rates,
    ...financeMonthTotals(period.key, ledger.payments, ledger.refunds, ledger.rates),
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

/**
 * At a glance for one month: current-batch direct students (the same set as
 * Pending vs Expected) who owe for the month and have not paid, split into
 * "pending" and "coming later" (a grace/deferral date is set) by monthOwed.
 * The current month reads the register fee status now, ignoring grace. A
 * past month reads the payment records instead of today's next due date
 * (which has moved on for anyone who paid since), on the same basis as
 * "Collected" (paidCycles): a monthly student whose programme had started by
 * the month and had not ended, who was not cancelled before the month ended,
 * and whose payments in sequence do not reach the month, is unpaid.
 * Full-plan students never owe a month. Orders placed after the month are
 * left out.
 */
export async function financeMonthOwed(period: { key: string; start: Date; end: Date; cycle: BillingCycle }, now = new Date()) {
  const past = period.end.getTime() <= now.getTime();
  const at = past ? new Date(period.end.getTime() - 1) : now;
  const { where } = await sirahAdminOrderWhere(new URLSearchParams({ batch: SIRAH_BATCH, partner: "direct" }));
  const [rates, orders] = await Promise.all([
    financeRates(),
    prisma.sirahOrder.findMany({
      where: { AND: [where, { isTest: false }, { createdAt: { lte: at } }] },
      select: {
        createdAt: true, countryName: true, phoneE164: true, plan: true, method: true, currency: true, amountMinor: true,
        paidMinor: true, refundedMinor: true, paidCount: true, pricingVersion: true, paymentState: true, enrolmentState: true,
        nextBillingAt: true, graceAccessUntil: true, cancelledAt: true, programmeStart: true, cycleBillingDay: true, cycleGraceDay: true, cycleFirstDueAt: true,
        user: { select: { fullName: true, email: true } },
        events: { where: { kind: { in: ["REFUND_PENDING", "FIRST", "RENEWAL"] } }, select: { kind: true, amountMinor: true, createdAt: true }, orderBy: { createdAt: "asc" } },
        paymentPlan: { select: { monthlyMinor: true } },
      },
    }),
  ]);
  // Grace is left out of the status here: it decides the split, not whether the month is paid.
  // Someone awaiting their first payment owes nothing yet, unless staff agreed a later date with them.
  const owesNow = (order: (typeof orders)[number]) => {
    const status = registerFeeStatus({ ...order, events: order.events.filter(event => event.kind === "REFUND_PENDING"), graceAccessUntil: null, hasMonthlyPlan: Boolean(order.paymentPlan) }, at);
    return feeStatusBucket(status) === "PENDING" || (status === REGISTER_AWAITING_FIRST_PAYMENT && order.graceAccessUntil !== null);
  };
  const rows = orders.map(order => {
    const cycles = past ? paidCycles(order, order.events.filter(event => event.kind !== "REFUND_PENDING").map(event => event.createdAt), period.cycle) : null;
    const unpaid = past
      ? order.plan !== "ANNUAL"
        && !(order.cancelledAt && order.cancelledAt < period.end)
        && cycles !== null
        && monthNumber(cycles.firstCycle) <= monthNumber(period.key) && monthNumber(period.key) <= monthNumber(cycles.lastOwed)
        && !cyclePaid(cycles, period.key)
      : owesNow(order);
    return {
      currency: order.currency,
      feeMinor: order.paymentPlan?.monthlyMinor ?? order.amountMinor,
      unpaid,
      deferred: order.graceAccessUntil !== null,
    };
  });
  return monthOwed(rows, rates);
}

/**
 * Referral partners' money due to TGA for the billing month, not yet
 * received: TGA's share from the Partners page's own report
 * (sirahPartnerReports, partnerCurrencySplit), less the month's remittances
 * marked PAID (partnerShareDue). The report covers the billing month that
 * contains the instant it is given, so a past month is read at its start.
 */
export async function financePartnerShareDue(
  period: { key: string; current: string; start: Date },
  remittances: { status: string; currency: string; amountMinor: number }[],
  rates: FxRates,
  now = new Date(),
) {
  const reports = await sirahPartnerReports(period.key === period.current ? now : period.start);
  const shares = reports.flatMap(report => report.revenue.map(currency => ({ partner: report.name, currency: currency.currency, amountMinor: partnerCurrencySplit(currency).tgaShare })));
  const paid = remittances.filter(item => item.status === "PAID");
  return {
    ...partnerShareDue(shares, paid, rates),
    partners: [...new Set(shares.filter(share => share.amountMinor > 0).map(share => share.partner))],
  };
}

/** A monthly (not full-plan) payment from TGA's own students: the "Collected" basis. */
/** Collected: TGA's own monthly students, never a test or excluded (test / junk) record. Unlike the
 * ledger, an archived record still counts: a payment made for a month stands whatever the record's
 * state now (archiving any record, paid or not, is a "kept" archive; a deleted one never had a payment). */
const COLLECTED_ORDER_WHERE = { isTest: false, excludedAt: null, course: { slug: SIRAH_SLUG }, partnerCode: null, NOT: { plan: "ANNUAL" } } satisfies Prisma.SirahOrderWhereInput;

/**
 * "Collected for <month>": the monthly fee of every one of TGA's own (direct,
 * non-test) monthly students who has paid for that billing month, in GBP.
 * Each student's FIRST and RENEWAL payments are matched to billing cycles in
 * sequence (paidCycles in lib/sirah/finance.ts): the 1st covers their first
 * cycle, the 2nd the next, and so on, whenever the money arrived. So an early
 * December fee counts in December and a late November fee in November, and a
 * past month keeps everyone who paid for it whatever their next due date is
 * now. The fee is the payment-plan instalment, else the order amount, as
 * for Pending. Full-plan (annual) students are left out: their money is
 * recognised 1/12 a month and shown as advance held. `accounts` splits the
 * total by the account the payment for that cycle landed in (financeAccount,
 * as in the ledger); its GBP figures add up to `gbpPence`.
 */
export async function financeMonthCollected(period: { key: string; cycle: BillingCycle }, rates: FxRates) {
  const orders = await prisma.sirahOrder.findMany({
    where: { ...COLLECTED_ORDER_WHERE, events: { some: { kind: { in: ["FIRST", "RENEWAL"] } } } },
    select: {
      id: true, currency: true, amountMinor: true, method: true, programmeStart: true, cycleBillingDay: true, cycleGraceDay: true, cycleFirstDueAt: true,
      paymentPlan: { select: { monthlyMinor: true } },
      events: { where: { kind: { in: ["FIRST", "RENEWAL"] } }, select: { provider: true, createdAt: true }, orderBy: { createdAt: "asc" } },
    },
  });
  const unconverted = new Set<string>();
  const gbp = (minor: number, currency: string) => {
    const pence = toGbpPence(minor, currency, rates);
    if (pence === null) { unconverted.add(currency); return 0; }
    return pence;
  };
  const accounts = new Map<FinanceAccount, Map<string, number>>();
  let students = 0;
  for (const order of orders) {
    const cycles = paidCycles(order, order.events.map(event => event.createdAt), period.cycle);
    const fee = order.paymentPlan?.monthlyMinor ?? order.amountMinor;
    if (!cycles || !cyclePaid(cycles, period.key) || !fee) continue;
    students++;
    const payment = order.events[monthNumber(period.key) - monthNumber(cycles.firstCycle)];
    const account = financeAccount(payment?.provider || order.method);
    const currencies = accounts.get(account) ?? new Map<string, number>();
    accounts.set(account, currencies);
    currencies.set(order.currency, (currencies.get(order.currency) ?? 0) + fee);
  }
  const byAccount = [...accounts].map(([account, currencies]) => [account, {
    currencies: [...currencies].map(([currency, amountMinor]) => ({ currency, amountMinor })).sort((a, b) => a.currency.localeCompare(b.currency)),
    gbpPence: [...currencies].reduce((sum, [currency, minor]) => sum + gbp(minor, currency), 0),
  }] as const);
  return {
    gbpPence: byAccount.reduce((sum, [, entry]) => sum + entry.gbpPence, 0),
    accounts: Object.fromEntries(byAccount) as Partial<Record<FinanceAccount, { currencies: { currency: string; amountMinor: number }[]; gbpPence: number }>>,
    students,
    unconverted: [...unconverted].sort(),
  };
}

/* ---------- Expenses and the teacher split ---------- */

/** The month's expenses (e.g. tools, staff), oldest first. */
export async function financeExpenses(month: string) {
  return prisma.expense.findMany({ where: { periodMonth: month }, orderBy: { createdAt: "asc" } });
}

/**
 * One teacher's split, month by month from the first month with any money,
 * advance or expense up to the current month (lib/sirah/finance.ts
 * teacherSplitSeries). Each month's base is the SAME figure as the Finance
 * page: recognised revenue in GBP (partner remittances included) less that
 * month's refunds (system + manual) less its expenses, at the host's agreed
 * share. Advances (TeacherAdvance, every currency in GBP) are recovered from
 * the shares in order, so each pound is recovered once. `month` picks the
 * month returned in full; `toDate` runs to the current month. For the admin
 * page: it carries expenses, refunds and the other share. Teachers get
 * teacherOwnShare instead.
 */
export async function financeTeacherSplit(month: string | undefined, host: { id: string; percent: number }, now = new Date()) {
  const [period, current] = await Promise.all([financePeriod(month, now), financePeriod(undefined, now)]);
  const [ledger, expenses, history] = await Promise.all([
    financeLedger(current.end, current.cycle),
    prisma.expense.findMany({ where: { periodMonth: { lte: current.key } }, orderBy: { createdAt: "asc" } }),
    teacherAdvanceHistory([host.id]),
  ]);
  const unconverted = new Set<string>();
  const gbp = (minor: number, currency: string) => {
    const pence = toGbpPence(minor, currency, ledger.rates);
    if (pence === null) { unconverted.add(currency); return 0; }
    return pence;
  };
  const advances = history.map(entry => ({ month: billingMonthOfDate(entry.occurredOn, current.cycle), gbp: gbp(entry.amountMinor, entry.currency) }));
  const starts = [...ledger.payments.map(item => item.month), ...ledger.refunds.map(item => item.month), ...expenses.map(item => item.periodMonth), period.key];
  const first = starts.reduce((min, key) => (monthNumber(key) < monthNumber(min) ? key : min), current.key);
  const months: string[] = [];
  for (let key = first; monthNumber(key) <= monthNumber(current.key); key = shiftMonth(key, 1)) months.push(key);
  const totals = new Map(months.map(key => [key, financeMonthTotals(key, ledger.payments, ledger.refunds, ledger.rates)]));
  for (const value of totals.values()) value.unconverted.forEach(code => unconverted.add(code));
  const series = teacherSplitSeries({
    months,
    percent: host.percent,
    advances,
    month: key => ({
      recognisedGbp: totals.get(key)!.gbp.recognised,
      refundsGbp: totals.get(key)!.gbp.refunds,
      expensesGbp: expenses.filter(item => item.periodMonth === key).reduce((sum, item) => sum + gbp(item.amountMinor, item.currency), 0),
    }),
  });
  const selected = series.months.find(item => item.month === period.key)!;
  const partner = totals.get(period.key)!.accounts.find(item => item.account === "PARTNER");
  return {
    period,
    ...selected,
    /** Partner remittances inside recognisedGbp, shown on the admin page so the total is transparent. */
    partnerGbp: partner?.gbp.recognised ?? 0,
    expenses: expenses.filter(item => item.periodMonth === period.key),
    toDate: series.toDate,
    unconverted: [...unconverted].sort(),
  };
}

export type FinanceTeacherSplit = Awaited<ReturnType<typeof financeTeacherSplit>>;

/**
 * What the teacher's own Earnings page may show: their percent, their share,
 * the advance recovered from it, the advance still outstanding, what is
 * payable, and the GBP "to date" summary (share earned, advance given,
 * recovered, remaining). Never recognised revenue, accounts, partner money,
 * refunds, expenses or the other share.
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
    toDate: {
      earnedGbp: split.toDate.earnedGbp,
      advanceGivenGbp: split.toDate.advanceGivenGbp,
      advanceRecoveredGbp: split.toDate.advanceRecoveredGbp,
      advanceRemainingGbp: split.toDate.advanceRemainingGbp,
    },
  };
}

/** Active Zoom hosts marked as revenue partners, with their agreed share, for the admin split. */
export async function financeRevenuePartners() {
  const hosts = await prisma.zoomHost.findMany({ where: { active: true, revenuePartner: true }, select: { id: true, email: true, revenueSharePercent: true }, orderBy: { email: "asc" } });
  return hosts.map(host => ({ id: host.id, email: host.email, percent: resolveSharePercent(host.revenueSharePercent) }));
}
