/* Finance reporting rules, defined once (the finance methodology spec).
 * Pure and client-safe: no database. services/finance.service.ts reads the
 * rows and hands them here; the admin Finance page only displays the result.
 *
 *   Accounts       STRIPE = TGA Stripe (UK bank, GBP). BANK_TRANSFER, JAZZCASH,
 *                  EASYPAISA, MANUAL = Sis Areej (PKR). Any other method (PayPal,
 *                  cash) is shown as "Other" so no money disappears.
 *   Month          The billing month (lib/sirah/billing-cycle.ts): "December"
 *                  is 7 Dec to 6 Jan, Pakistan time, on the 7th. The service
 *                  stamps every row with its billing month key.
 *   Cash received  FIRST + RENEWAL payment events in the month.
 *   Recognised     Monthly-plan payments in the month they are paid. ANNUAL
 *                  (full-plan) payments 1/12 a month from the month paid; the
 *                  rest is "advance held".
 *   Refunds        Deducted in the month they happened: system refunds and
 *                  manual refunds marked SENT.
 *   Partner        A referral partner's PAID remittance counts as received and
 *                  recognised in the month it is for (PartnerRemittance).
 *   Expenses       Each is OPERATING or TEACHER_PAY (EXPENSE_CATEGORIES).
 *   Statement      Gross − Refunds − Operating = Net before teacher; − Teacher
 *                  pay = TGA net (financeStatement), the same lines every month.
 *   GBP            Each currency converted with editable "units per GBP 1" rates.
 */

import { currencyScale } from "./catalog";
import { addCycles, billingMonthKey, firstRenewalAfterPayment, orderCycle, CYCLE_PAYMENTS, type BillingCycle, type CycleFields } from "./billing-cycle";

export type FinanceAccount = "STRIPE" | "AREEJ" | "PARTNER" | "OTHER";
export const FINANCE_ACCOUNTS: readonly FinanceAccount[] = ["STRIPE", "AREEJ", "PARTNER", "OTHER"];
export const FINANCE_ACCOUNT_LABELS: Record<FinanceAccount, string> = {
  STRIPE: "TGA Stripe (UK bank, GBP)",
  AREEJ: "Sis Areej (PKR)",
  PARTNER: "Referral partner remittances",
  OTHER: "Other methods",
};
const AREEJ_METHODS = ["BANK_TRANSFER", "BANK", "JAZZCASH", "EASYPAISA", "MANUAL"];

/** Which account a payment landed in, from the event's provider (or the order's method). Never PARTNER: remittances are their own records. */
export function financeAccount(method: string | null | undefined): FinanceAccount {
  const value = (method ?? "").trim().toUpperCase();
  if (value === "STRIPE") return "STRIPE";
  if (AREEJ_METHODS.includes(value)) return "AREEJ";
  return "OTHER";
}

/** A full-plan (ANNUAL) payment is earned over this many months. */
export const ANNUAL_RECOGNITION_MONTHS = 12;

/** "2026-11" to a running month number, so months can be subtracted. */
export function monthNumber(month: string) {
  const [year, number] = month.split("-").map(Number);
  return year * 12 + (number - 1);
}

/** "2026-11" shifted by `by` months, e.g. shiftMonth("2026-01", -1) = "2025-12". */
export function shiftMonth(month: string, by: number) {
  const value = monthNumber(month) + by;
  return `${Math.floor(value / 12)}-${String((value % 12) + 1).padStart(2, "0")}`;
}

/**
 * One payment's position at the end of `month`: what it recognises in that
 * month and what is still held as an advance. Monthly payments are earned in
 * full in the month paid. An annual payment earns round(A × k / 12) by its
 * k-th month, so the twelve monthly parts always add up to exactly A.
 */
export function recognition(amountMinor: number, paidMonth: string, month: string, annual: boolean) {
  const elapsed = monthNumber(month) - monthNumber(paidMonth) + 1; // 1 = the month it was paid
  if (elapsed < 1) return { recognisedMinor: 0, advanceHeldMinor: 0 };
  if (!annual) return { recognisedMinor: elapsed === 1 ? amountMinor : 0, advanceHeldMinor: 0 };
  const months = ANNUAL_RECOGNITION_MONTHS;
  const earned = (k: number) => Math.round((amountMinor * Math.min(Math.max(k, 0), months)) / months);
  return { recognisedMinor: earned(elapsed) - earned(elapsed - 1), advanceHeldMinor: amountMinor - earned(elapsed) };
}

/* ---------- FX ---------- */

/** Units of each currency per GBP 1. */
export type FxRates = Record<string, number>;

/** The seeded starting rates (the FxRate migration inserts the same values). */
export const DEFAULT_FX_RATES: FxRates = { GBP: 1, PKR: 370, INR: 106, USD: 1.27, EUR: 1.17, SEK: 13.3, CAD: 1.73, SAR: 4.76 };

/** Minor units of `currency` to pence, or null when there is no usable rate. */
export function toGbpPence(minor: number, currency: string, rates: FxRates) {
  if (currency === "GBP") return minor;
  const rate = rates[currency];
  if (!(typeof rate === "number" && Number.isFinite(rate) && rate > 0)) return null;
  return Math.round(((minor / 10 ** currencyScale(currency)) / rate) * 100);
}

/** Pence as "£1,066.19", negative as "−£323.89". */
export function formatGbp(pence: number) {
  const text = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Math.abs(pence) / 100);
  return pence < 0 ? `−${text}` : text;
}

/* ---------- One month ---------- */

/** A FIRST or RENEWAL payment event, with the Asia/Karachi month it was received in. */
export type FinancePayment = { account: FinanceAccount; currency: string; amountMinor: number; month: string; annual: boolean };
/** A refund, with the month it happened in. */
export type FinanceRefund = { account: FinanceAccount; currency: string; amountMinor: number; month: string };

export type FinanceCurrencyLine = { currency: string; cashMinor: number; recognisedMinor: number; refundMinor: number; advanceHeldMinor: number };
export type FinanceGbp = { cash: number; recognised: number; refunds: number; netCash: number; netRecognised: number; advanceHeld: number };
export type FinanceAccountMonth = { account: FinanceAccount; label: string; currencies: FinanceCurrencyLine[]; gbp: FinanceGbp };

const emptyGbp = (): FinanceGbp => ({ cash: 0, recognised: 0, refunds: 0, netCash: 0, netRecognised: 0, advanceHeld: 0 });

function addGbp(target: FinanceGbp, line: FinanceCurrencyLine, rates: FxRates, unconverted: Set<string>) {
  const convert = (minor: number) => {
    if (!minor) return 0;
    const pence = toGbpPence(minor, line.currency, rates);
    if (pence === null) { unconverted.add(line.currency); return 0; }
    return pence;
  };
  const cash = convert(line.cashMinor), recognised = convert(line.recognisedMinor), refunds = convert(line.refundMinor), advance = convert(line.advanceHeldMinor);
  target.cash += cash; target.recognised += recognised; target.refunds += refunds; target.advanceHeld += advance;
  target.netCash = target.cash - target.refunds;
  target.netRecognised = target.recognised - target.refunds;
}

/**
 * The month's figures per account and per currency, and in GBP. `payments`
 * should hold every received event from 11 months before `month` up to its
 * end, so the advance on annual payments is complete; later payments are
 * ignored. Refunds count only in their own month. A currency without a rate
 * is left out of the GBP figures and named in `unconverted`.
 */
export function financeMonthTotals(month: string, payments: FinancePayment[], refunds: FinanceRefund[], rates: FxRates) {
  const lines = new Map<string, FinanceCurrencyLine>();
  const line = (account: FinanceAccount, currency: string) => {
    const key = `${account}\0${currency}`;
    let value = lines.get(key);
    if (!value) { value = { currency, cashMinor: 0, recognisedMinor: 0, refundMinor: 0, advanceHeldMinor: 0 }; lines.set(key, value); }
    return value;
  };
  for (const payment of payments) {
    if (monthNumber(payment.month) > monthNumber(month)) continue;
    const { recognisedMinor, advanceHeldMinor } = recognition(payment.amountMinor, payment.month, month, payment.annual);
    const cashMinor = payment.month === month ? payment.amountMinor : 0;
    if (!cashMinor && !recognisedMinor && !advanceHeldMinor) continue;
    const target = line(payment.account, payment.currency);
    target.cashMinor += cashMinor; target.recognisedMinor += recognisedMinor; target.advanceHeldMinor += advanceHeldMinor;
  }
  for (const refund of refunds) {
    if (refund.month !== month) continue;
    line(refund.account, refund.currency).refundMinor += refund.amountMinor;
  }
  const unconverted = new Set<string>();
  const total = emptyGbp();
  const accounts: FinanceAccountMonth[] = FINANCE_ACCOUNTS.map(account => {
    const currencies = [...lines].filter(([key]) => key.startsWith(`${account}\0`)).map(([, value]) => value).sort((a, b) => a.currency.localeCompare(b.currency));
    const gbp = emptyGbp();
    for (const value of currencies) { addGbp(gbp, value, rates, unconverted); addGbp(total, value, rates, unconverted); }
    return { account, label: FINANCE_ACCOUNT_LABELS[account], currencies, gbp };
  }).filter(account => account.account !== "OTHER" || account.currencies.length > 0);
  return { month, accounts, gbp: total, unconverted: [...unconverted].sort() };
}

export type FinanceMonthTotals = ReturnType<typeof financeMonthTotals>;

/* ---------- Pending vs Expected (fee status, as on the register sheet) ---------- */

/**
 * Expected: staff gave access until a committed date and the student replied
 * (fee status contains "access granted to"). Pending: the current cycle is
 * unpaid with no reply (fee status contains "pending", or "Card declined").
 * A pending refund ("(refund pending)") is not an unpaid fee. Null otherwise.
 */
export function feeStatusBucket(status: string): "EXPECTED" | "PENDING" | null {
  const text = status.toLowerCase();
  if (text.includes("access granted to")) return "EXPECTED";
  const fee = text.replace("(refund pending)", "");
  if (fee.includes("pending") || fee.includes("card declined")) return "PENDING";
  return null;
}

/** "… - access granted to 31 Dec 2026 (reason: …)" to "31 Dec 2026"; null when absent. */
export function committedDate(status: string) {
  return /access granted to (\d{1,2} [A-Za-z]{3,9} \d{4})/i.exec(status)?.[1] ?? null;
}

export type FeeStatusRow = { name: string; method: string | null; currency: string; feeMinor: number; status: string };
export type FeeStatusTotals = { students: number; stripeGbpPence: number; stripe: Map<string, number>; manual: Map<string, number> };

/**
 * Pending and Expected totals: Stripe (card) fees converted to one GBP figure,
 * every other method kept per currency. Expected also lists each committed
 * student with the date they committed to, soonest first.
 */
export function pendingExpected(rows: FeeStatusRow[], rates: FxRates) {
  const blank = (): FeeStatusTotals => ({ students: 0, stripeGbpPence: 0, stripe: new Map(), manual: new Map() });
  const pending = blank(), expected = blank();
  const unconverted = new Set<string>();
  const committed: (FeeStatusRow & { committedOn: string | null })[] = [];
  for (const row of rows) {
    const bucket = feeStatusBucket(row.status);
    if (!bucket) continue;
    const target = bucket === "PENDING" ? pending : expected;
    target.students++;
    if (financeAccount(row.method) === "STRIPE") {
      target.stripe.set(row.currency, (target.stripe.get(row.currency) ?? 0) + row.feeMinor);
      const pence = toGbpPence(row.feeMinor, row.currency, rates);
      if (pence === null) unconverted.add(row.currency); else target.stripeGbpPence += pence;
    } else target.manual.set(row.currency, (target.manual.get(row.currency) ?? 0) + row.feeMinor);
    if (bucket === "EXPECTED") committed.push({ ...row, committedOn: committedDate(row.status) });
  }
  const when = (value: string | null) => (value ? Date.parse(`${value} UTC`) : Number.POSITIVE_INFINITY);
  committed.sort((a, b) => when(a.committedOn) - when(b.committedOn) || a.name.localeCompare(b.name));
  const groups = (map: Map<string, number>) => [...map].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amountMinor]) => ({ currency, amountMinor }));
  const shape = (value: FeeStatusTotals) => ({ students: value.students, stripeGbpPence: value.stripeGbpPence, stripe: groups(value.stripe), manual: groups(value.manual) });
  return { pending: shape(pending), expected: shape(expected), committed, unconverted: [...unconverted].sort() };
}

/* ---------- Expense categories ---------- */

export type ExpenseCategory = "OPERATING" | "TEACHER_PAY";
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ["OPERATING", "TEACHER_PAY"];
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = { OPERATING: "Operating", TEACHER_PAY: "Teacher pay" };

/** The stored category; anything unknown counts as Operating, the column's default. */
export function expenseCategory(value: string): ExpenseCategory {
  return value === "TEACHER_PAY" ? "TEACHER_PAY" : "OPERATING";
}

/* ---------- At a glance: what is still owed for one month ---------- */

export type MonthOwedRow = { currency: string; feeMinor: number; unpaid: boolean; deferred: boolean };
export type MonthOwedTotal = { students: number; gbpPence: number };

/**
 * The "at a glance" split of students who owe for a month and have not paid:
 * an unpaid order with an open "pay later" date (`deferred`: graceAccessUntil
 * still in the future) is "coming later"; every other unpaid order, one whose
 * date has passed included, is "pending". A paid order is in neither. Each owes their monthly agreed fee, converted to GBP.
 */
export function monthOwed(rows: MonthOwedRow[], rates: FxRates) {
  const pending: MonthOwedTotal = { students: 0, gbpPence: 0 }, comingLater: MonthOwedTotal = { students: 0, gbpPence: 0 };
  const unconverted = new Set<string>();
  for (const row of rows) {
    if (!row.unpaid) continue;
    const target = row.deferred ? comingLater : pending;
    target.students++;
    const pence = toGbpPence(row.feeMinor, row.currency, rates);
    if (pence === null) unconverted.add(row.currency); else target.gbpPence += pence;
  }
  return { pending, comingLater, unconverted: [...unconverted].sort() };
}

/**
 * A referral partner's money still due to TGA for a month: TGA's share of
 * what the partner's students paid (the Partners page's "TGA share") less the
 * partner remittances already marked PAID for that month (those are in
 * "Received this month"), in GBP, never below zero. The partner's own share
 * is never TGA's and is not passed in.
 */
export function partnerShareDue(shares: { currency: string; amountMinor: number }[], remitted: { currency: string; amountMinor: number }[], rates: FxRates) {
  const unconverted = new Set<string>();
  const gbp = (rows: { currency: string; amountMinor: number }[]) => rows.reduce((sum, row) => {
    const pence = toGbpPence(row.amountMinor, row.currency, rates);
    if (pence === null) { unconverted.add(row.currency); return sum; }
    return sum + pence;
  }, 0);
  const shareGbpPence = gbp(shares), remittedGbpPence = gbp(remitted);
  return { shareGbpPence, remittedGbpPence, dueGbpPence: Math.max(0, shareGbpPence - remittedGbpPence), unconverted: [...unconverted].sort() };
}

/** Shown with the month's figures on the admin Finance page and the teacher Earnings page. */
export const FINANCE_ADVANCE_NOTE = "Note: a 300 advance was given at the start of the course. It is settled manually between TGA and the teacher, and is not included in or deducted from the figures above.";

/**
 * The "At a glance" figures for one month, in pence: Net = Collected −
 * Refunds − Expenses, what is pending, and what is coming later (students with
 * a promised date plus the partner share still due). No share or advance is
 * applied. Expenses here are all of them; operating costs and teacher pay are
 * also given apart. One in a currency without a rate is left out and named.
 */
export function financeGlance(input: {
  label: string;
  collectedGbp: number;
  refundsGbp: number;
  expenses: { currency: string; amountMinor: number; category: string }[];
  owed: { pending: MonthOwedTotal; comingLater: MonthOwedTotal };
  partnerDue: { dueGbpPence: number; partners: string[] };
  rates: FxRates;
}) {
  const { collectedGbp, refundsGbp, owed, partnerDue } = input;
  const unconverted = new Set<string>();
  let operatingGbp = 0, teacherPayGbp = 0;
  for (const item of input.expenses) {
    const pence = toGbpPence(item.amountMinor, item.currency, input.rates);
    if (pence === null) unconverted.add(item.currency);
    else if (expenseCategory(item.category) === "TEACHER_PAY") teacherPayGbp += pence;
    else operatingGbp += pence;
  }
  const expensesGbp = operatingGbp + teacherPayGbp;
  return {
    monthName: input.label.split(" ")[0],
    collectedGbp,
    refundsGbp,
    expensesGbp,
    operatingGbp,
    teacherPayGbp,
    netGbp: collectedGbp - refundsGbp - expensesGbp,
    pending: owed.pending,
    comingLater: {
      students: owed.comingLater.students,
      gbpPence: owed.comingLater.gbpPence + partnerDue.dueGbpPence,
      studentsGbpPence: owed.comingLater.gbpPence,
      partnerGbpPence: partnerDue.dueGbpPence,
      partners: partnerDue.dueGbpPence > 0 ? partnerDue.partners : [],
    },
    unconverted: [...unconverted].sort(),
  };
}

export type FinanceGlance = ReturnType<typeof financeGlance>;

/* ---------- The monthly statement and month-over-month ---------- */

/** One of TGA's own students in a month's Gross (paid, pending or coming later), with their fee in pence. */
export type StudentFee = { id: string; gbpPence: number };

/**
 * One month's statement, in pence, the same lines every month:
 *   Gross (our own students: collected + pending + coming later; plus the
 *   partner share: remitted + still due) − Refunds − Operating expenses
 *   = Net before teacher − Teacher pay = TGA net.
 * The partner share counts what was remitted as well as what is due, so Gross
 * does not fall on the day a partner pays.
 */
export function financeStatement(input: { glance: FinanceGlance; collectedStudents: number; partnerRemittedGbp: number; partners: string[] }) {
  const { glance, partnerRemittedGbp } = input;
  const ownGbp = glance.collectedGbp + glance.pending.gbpPence + glance.comingLater.studentsGbpPence;
  const partnerDueGbp = glance.comingLater.partnerGbpPence;
  const partnerGbp = partnerRemittedGbp + partnerDueGbp;
  const grossGbp = ownGbp + partnerGbp;
  const netBeforeTeacherGbp = grossGbp - glance.refundsGbp - glance.operatingGbp;
  return {
    monthName: glance.monthName,
    collected: { students: input.collectedStudents, gbpPence: glance.collectedGbp },
    pending: glance.pending,
    comingLater: { students: glance.comingLater.students, gbpPence: glance.comingLater.studentsGbpPence },
    ownGbp,
    partners: input.partners,
    partnerRemittedGbp,
    partnerDueGbp,
    partnerGbp,
    grossGbp,
    refundsGbp: glance.refundsGbp,
    operatingGbp: glance.operatingGbp,
    netBeforeTeacherGbp,
    teacherPayGbp: glance.teacherPayGbp,
    tgaNetGbp: netBeforeTeacherGbp - glance.teacherPayGbp,
  };
}

export type FinanceStatement = ReturnType<typeof financeStatement>;

/**
 * A month next to the one before. Costs are signed (negative), so a negative
 * difference always means less money, and the differences add up to the
 * change in TGA net. The Gross change is the partner share's change plus our
 * own students' change; the latter is students in this month only (`joined`),
 * less students in the previous month only (`left`), plus `feeChangeGbp`:
 * everything else (a changed fee, and pennies of rounding), so the parts
 * always add up exactly.
 */
export function compareStatements(
  current: { statement: FinanceStatement; students: StudentFee[] },
  previous: { statement: FinanceStatement; students: StudentFee[] },
) {
  const a = current.statement, b = previous.statement;
  const line = (now: number, before: number) => ({ current: now, previous: before, difference: now - before });
  const less = (now: number, before: number) => line(now ? -now : 0, before ? -before : 0);
  const onlyIn = (rows: StudentFee[], others: StudentFee[]) => {
    const ids = new Set(others.map(row => row.id));
    const only = rows.filter(row => !ids.has(row.id));
    return { students: new Set(only.map(row => row.id)).size, gbpPence: only.reduce((sum, row) => sum + row.gbpPence, 0) };
  };
  const joined = onlyIn(current.students, previous.students), left = onlyIn(previous.students, current.students);
  const own = line(a.ownGbp, b.ownGbp);
  return {
    lines: {
      gross: line(a.grossGbp, b.grossGbp),
      collected: line(a.collected.gbpPence, b.collected.gbpPence),
      pending: line(a.pending.gbpPence, b.pending.gbpPence),
      comingLater: line(a.comingLater.gbpPence, b.comingLater.gbpPence),
      partner: line(a.partnerGbp, b.partnerGbp),
      refunds: less(a.refundsGbp, b.refundsGbp),
      operating: less(a.operatingGbp, b.operatingGbp),
      netBeforeTeacher: line(a.netBeforeTeacherGbp, b.netBeforeTeacherGbp),
      teacherPay: less(a.teacherPayGbp, b.teacherPayGbp),
      tgaNet: line(a.tgaNetGbp, b.tgaNetGbp),
    },
    grossChange: {
      partnerGbp: a.partnerGbp - b.partnerGbp,
      ownGbp: own.difference,
      joined,
      left,
      feeChangeGbp: own.difference - joined.gbpPence + left.gbpPence,
    },
  };
}

export type FinanceStatementComparison = ReturnType<typeof compareStatements>;

/* ---------- Teacher split (planning) ---------- */

/**
 * The teacher's split of one month, all in pence, for the admin Finance page
 * only. The base is the month's recognised revenue (partner remittances
 * included) less that month's refunds and operating expenses; teacher pay is
 * never in `expensesGbp`, or it would reduce itself. The teacher's share is
 * their percent of the base, never below zero. Advances are settled manually
 * and never enter it (FINANCE_ADVANCE_NOTE).
 */
export function teacherSplit(input: { recognisedGbp: number; refundsGbp: number; expensesGbp: number; percent: number }) {
  const { recognisedGbp, refundsGbp, expensesGbp, percent } = input;
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error("The share must be between 0 and 100 percent.");
  const netGbp = recognisedGbp - refundsGbp - expensesGbp;
  const shareGbp = Math.max(0, Math.round((netGbp * percent) / 100));
  return {
    recognisedGbp,
    refundsGbp,
    expensesGbp,
    netGbp,
    percent,
    otherPercent: Math.round((100 - percent) * 100) / 100,
    shareGbp,
    otherShareGbp: Math.max(0, netGbp) - shareGbp,
  };
}

export type FinanceTeacherSplitView = ReturnType<typeof teacherSplit> & { email: string; partnerGbp: number };

/* ---------- Which billing months a monthly student has paid for ---------- */

/**
 * The billing months a monthly student's payments cover, by SEQUENCE, not by
 * the date each payment was made: the 1st payment covers the student's first
 * cycle, the 2nd the next, and so on, exactly as billing moves the due date
 * on one cycle per verified payment (billing-cycle.ts dueAfterPayments). So a
 * December fee paid early in November is December's, and a November fee paid
 * late in December is November's.
 *
 * The first cycle is the month the student STARTED (programmeStart, else
 * their first payment): the month that start's first payment pays for, by
 * billing's own rule (firstRenewalAfterPayment: the first payment pays for the
 * Pakistan calendar month it is made in, and renewals follow from the next
 * one). It is not read from cycleFirstDueAt: that is the first RENEWAL, and
 * some late-November joiners still carry 7 January from the old 15-day rule,
 * which would make December their first month. `payments` are the FIRST and
 * RENEWAL event dates; null when there are none. `lastOwed` is the last month
 * of the programme (twelve cycles).
 */
export function paidCycles(order: CycleFields & { programmeStart?: Date | null }, payments: Date[], cycle: BillingCycle) {
  if (!payments.length) return null;
  return paidCyclesFrom(order, order.programmeStart ?? new Date(Math.min(...payments.map(at => at.getTime()))), payments.length, cycle);
}

/** paidCycles from the start date and the number of payments alone. Also the
 * rule behind who owes the current month (lib/sirah/paid-through.ts). */
export function paidCyclesFrom(order: CycleFields, start: Date, paidCount: number, cycle: BillingCycle) {
  if (paidCount < 1) return null;
  const own = orderCycle(order) ?? cycle;
  const firstCycle = billingMonthKey(addCycles(firstRenewalAfterPayment(start, own), -1, own), own);
  return {
    firstCycle,
    paidThrough: shiftMonth(firstCycle, Math.min(paidCount, CYCLE_PAYMENTS) - 1),
    lastOwed: shiftMonth(firstCycle, CYCLE_PAYMENTS - 1),
  };
}

/** True when `month` is one of the cycles paidCycles says were paid for. */
export function cyclePaid(cycles: { firstCycle: string; paidThrough: string } | null, month: string) {
  return cycles !== null && monthNumber(cycles.firstCycle) <= monthNumber(month) && monthNumber(month) <= monthNumber(cycles.paidThrough);
}
