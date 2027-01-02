import "server-only";
import type { FinanceRefundAccount, ManualRefundStatus, PartnerRemittanceStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAdminAction } from "@/lib/audit/admin-log";
import type { StaffActor } from "@/lib/auth/admin-actor";
import { decimalToMinor } from "@/lib/sirah/catalog";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { EXPENSE_ACCOUNTS, EXPENSE_CATEGORIES, type ExpenseAccount, type ExpenseCategory } from "@/lib/sirah/finance";

/* Finance records the payment system does not hold: manual refunds, referral
 * partner remittances and the FX rates. Every change is validated here and
 * written with an admin activity-log row in the same transaction. These
 * records never touch an order, a payment, access or billing. */

export class FinanceRecordError extends Error {}

const MAX_MINOR = 2147483647; // INTEGER column
const actorLabel = (actor: StaffActor) => (actor.email ?? actor.role).slice(0, 320);

function currencyCode(value: string) {
  const currency = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new FinanceRecordError("Enter a three-letter currency code, for example PKR.");
  return currency;
}

function amountMinor(value: string, currency: string) {
  let minor: number;
  try { minor = decimalToMinor(value.trim().replaceAll(",", ""), currency); } catch { throw new FinanceRecordError("Enter a valid amount for this currency."); }
  if (minor <= 0 || minor > MAX_MINOR) throw new FinanceRecordError("Enter an amount above zero within the supported limit.");
  return minor;
}

function note(value: string) {
  const text = value.trim();
  if (text.length > 500) throw new FinanceRecordError("Keep the note to 500 characters.");
  return text || null;
}

/** A calendar date (YYYY-MM-DD), not in the future (Pakistan time). */
function pastDate(value: string) {
  const date = value.trim();
  const at = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(at.getTime()) || at.toISOString().slice(0, 10) !== date || date > pakistanCalendarDate(new Date()))
    throw new FinanceRecordError("Choose a valid date that is not in the future.");
  return at;
}

function monthKey(value: string) {
  const month = value.trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new FinanceRecordError("Choose a month.");
  return month;
}

/* ---------- Manual refunds ---------- */

export type ManualRefundInput = { studentName: string; orderId: string; currency: string; amount: string; account: string; occurredOn: string; status: string; note: string };

export async function createManualRefund(input: ManualRefundInput, actor: StaffActor) {
  const studentName = input.studentName.trim();
  if (!studentName || studentName.length > 191) throw new FinanceRecordError("Enter the student's name (up to 191 characters).");
  const currency = currencyCode(input.currency);
  const minor = amountMinor(input.amount, currency);
  if (input.account !== "STRIPE" && input.account !== "AREEJ") throw new FinanceRecordError("Choose the account the refund was paid from.");
  if (input.status !== "SENT" && input.status !== "PENDING") throw new FinanceRecordError("Choose whether the refund was sent or is pending.");
  const occurredOn = pastDate(input.occurredOn);
  const orderId = input.orderId.trim() || null;
  if (orderId && !(await prisma.sirahOrder.findUnique({ where: { id: orderId }, select: { id: true } })))
    throw new FinanceRecordError("No order has that id. Leave it blank if you do not have it.");
  return prisma.$transaction(async tx => {
    const row = await tx.manualRefund.create({
      data: { studentName, orderId, currency, amountMinor: minor, account: input.account as FinanceRefundAccount, occurredOn, status: input.status as ManualRefundStatus, note: note(input.note), createdBy: actorLabel(actor) },
      select: { id: true },
    });
    await recordAdminAction(actor, { action: "FINANCE_MANUAL_REFUND_ADDED", targetType: "ManualRefund", targetId: row.id, details: { studentName, currency, amountMinor: minor, account: input.account, occurredOn: input.occurredOn, status: input.status } }, tx);
    return row;
  });
}

/** A pending manual refund has been sent: it then comes off the month of `sentOn`. */
export async function markManualRefundSent(id: string, sentOn: string, actor: StaffActor) {
  const occurredOn = pastDate(sentOn);
  return prisma.$transaction(async tx => {
    const row = await tx.manualRefund.findUnique({ where: { id }, select: { id: true, status: true, occurredOn: true } });
    if (!row) throw new FinanceRecordError("That refund no longer exists.");
    if (row.status === "SENT") throw new FinanceRecordError("That refund is already marked sent.");
    await tx.manualRefund.update({ where: { id }, data: { status: "SENT", occurredOn } });
    await recordAdminAction(actor, { action: "FINANCE_MANUAL_REFUND_SENT", targetType: "ManualRefund", targetId: id, details: { from: row.occurredOn.toISOString().slice(0, 10), sentOn } }, tx);
  });
}

/** Remove a refund recorded by mistake. The activity log keeps what it was. */
export async function deleteManualRefund(id: string, actor: StaffActor) {
  return prisma.$transaction(async tx => {
    const row = await tx.manualRefund.findUnique({ where: { id } });
    if (!row) throw new FinanceRecordError("That refund no longer exists.");
    await tx.manualRefund.delete({ where: { id } });
    await recordAdminAction(actor, { action: "FINANCE_MANUAL_REFUND_REMOVED", targetType: "ManualRefund", targetId: id, details: { studentName: row.studentName, currency: row.currency, amountMinor: row.amountMinor, account: row.account, occurredOn: row.occurredOn.toISOString().slice(0, 10), status: row.status } }, tx);
  });
}

/* ---------- Partner remittances ---------- */

export type PartnerRemittanceInput = { partnerName: string; periodMonth: string; currency: string; amount: string; status: string; note: string };

export async function createPartnerRemittance(input: PartnerRemittanceInput, actor: StaffActor) {
  const partnerName = input.partnerName.trim();
  if (!partnerName || partnerName.length > 191) throw new FinanceRecordError("Enter the partner's name.");
  const periodMonth = monthKey(input.periodMonth);
  const currency = currencyCode(input.currency);
  const minor = amountMinor(input.amount, currency);
  if (input.status !== "PAID" && input.status !== "UPCOMING") throw new FinanceRecordError("Choose whether the remittance is paid or upcoming.");
  return prisma.$transaction(async tx => {
    const row = await tx.partnerRemittance.create({
      data: { partnerName, periodMonth, currency, amountMinor: minor, status: input.status as PartnerRemittanceStatus, note: note(input.note), createdBy: actorLabel(actor) },
      select: { id: true },
    });
    await recordAdminAction(actor, { action: "FINANCE_REMITTANCE_ADDED", targetType: "PartnerRemittance", targetId: row.id, details: { partnerName, periodMonth, currency, amountMinor: minor, status: input.status } }, tx);
    return row;
  });
}

export async function markPartnerRemittancePaid(id: string, actor: StaffActor) {
  return prisma.$transaction(async tx => {
    const row = await tx.partnerRemittance.findUnique({ where: { id }, select: { status: true } });
    if (!row) throw new FinanceRecordError("That remittance no longer exists.");
    if (row.status === "PAID") throw new FinanceRecordError("That remittance is already marked paid.");
    await tx.partnerRemittance.update({ where: { id }, data: { status: "PAID" } });
    await recordAdminAction(actor, { action: "FINANCE_REMITTANCE_PAID", targetType: "PartnerRemittance", targetId: id }, tx);
  });
}

export async function deletePartnerRemittance(id: string, actor: StaffActor) {
  return prisma.$transaction(async tx => {
    const row = await tx.partnerRemittance.findUnique({ where: { id } });
    if (!row) throw new FinanceRecordError("That remittance no longer exists.");
    await tx.partnerRemittance.delete({ where: { id } });
    await recordAdminAction(actor, { action: "FINANCE_REMITTANCE_REMOVED", targetType: "PartnerRemittance", targetId: id, details: { partnerName: row.partnerName, periodMonth: row.periodMonth, currency: row.currency, amountMinor: row.amountMinor, status: row.status } }, tx);
  });
}

/* ---------- FX rates ---------- */

/** "370" or "1.27": units of the currency per GBP 1, above zero, up to 6 decimals. */
export function parseFxRate(value: string) {
  const text = value.trim();
  if (!/^\d{1,8}(\.\d{1,6})?$/.test(text) || !(Number(text) > 0)) throw new FinanceRecordError("Enter a rate above zero, with up to six decimals.");
  return text;
}

/** Save changed rates (currency to "units per GBP 1"). GBP is always 1. Returns how many changed. */
export async function saveFxRates(input: Record<string, string>, actor: StaffActor) {
  const next = new Map<string, string>();
  for (const [code, value] of Object.entries(input)) {
    if (!value.trim()) continue;
    const currency = currencyCode(code);
    if (currency === "GBP") continue;
    next.set(currency, parseFxRate(value));
  }
  return prisma.$transaction(async tx => {
    const current = new Map((await tx.fxRate.findMany()).map(row => [row.currency, row.perGbp.toString()]));
    let changed = 0;
    for (const [currency, value] of next) {
      const before = current.get(currency);
      if (before !== undefined && Number(before) === Number(value)) continue;
      await tx.fxRate.upsert({ where: { currency }, create: { currency, perGbp: value }, update: { perGbp: value } });
      await recordAdminAction(actor, { action: "FINANCE_FX_RATE_SET", targetType: "FxRate", targetId: currency, details: { from: before ?? null, to: value } }, tx);
      changed++;
    }
    return changed;
  });
}

/* ---------- Expenses ---------- */

export type ExpenseInput = { periodMonth: string; category: string; account: string; label: string; currency: string; amount: string; note: string };

function expenseCategoryInput(value: string): ExpenseCategory {
  const category = EXPENSE_CATEGORIES.find(item => item === value);
  if (!category) throw new FinanceRecordError("Choose a category: Operating expenses or Salaries.");
  return category;
}

function expenseAccountInput(value: string): ExpenseAccount {
  const account = EXPENSE_ACCOUNTS.find(item => item === value);
  if (!account) throw new FinanceRecordError("Choose the account it was deducted from: Stripe, Manual / Bank or Other.");
  return account;
}

function expenseData(input: ExpenseInput) {
  const periodMonth = monthKey(input.periodMonth);
  const category = expenseCategoryInput(input.category);
  const account = expenseAccountInput(input.account);
  const label = input.label.trim();
  if (!label || label.length > 191) throw new FinanceRecordError("Enter who was paid (up to 191 characters).");
  const currency = currencyCode(input.currency);
  return { periodMonth, category, account, label, currency, amountMinor: amountMinor(input.amount, currency), note: note(input.note) };
}

const expenseFields = (row: { periodMonth: string; category: string; account: ExpenseAccount; label: string; currency: string; amountMinor: number; note: string | null }) =>
  ({ periodMonth: row.periodMonth, category: row.category, account: row.account, label: row.label, currency: row.currency, amountMinor: row.amountMinor, note: row.note });

export async function createExpense(input: ExpenseInput, actor: StaffActor) {
  const data = expenseData(input);
  return prisma.$transaction(async tx => {
    const row = await tx.expense.create({ data: { ...data, createdBy: actorLabel(actor) }, select: { id: true } });
    await recordAdminAction(actor, { action: "FINANCE_EXPENSE_ADDED", targetType: "Expense", targetId: row.id, details: data }, tx);
    return row;
  });
}

/** Correct an entry: category, account, payee, month, amount or note. The activity log keeps it as it was before and after. */
export async function updateExpense(id: string, input: ExpenseInput, actor: StaffActor) {
  const data = expenseData(input);
  return prisma.$transaction(async tx => {
    const row = await tx.expense.findUnique({ where: { id } });
    if (!row) throw new FinanceRecordError("That expense no longer exists.");
    const before = expenseFields(row);
    if (JSON.stringify(before) === JSON.stringify(expenseFields(data))) return;
    await tx.expense.update({ where: { id }, data });
    await recordAdminAction(actor, { action: "FINANCE_EXPENSE_EDITED", targetType: "Expense", targetId: id, details: { before, after: data } }, tx);
  });
}

export async function deleteExpense(id: string, actor: StaffActor) {
  return prisma.$transaction(async tx => {
    const row = await tx.expense.findUnique({ where: { id } });
    if (!row) throw new FinanceRecordError("That expense no longer exists.");
    await tx.expense.delete({ where: { id } });
    await recordAdminAction(actor, { action: "FINANCE_EXPENSE_REMOVED", targetType: "Expense", targetId: id, details: { periodMonth: row.periodMonth, category: row.category, account: row.account, label: row.label, currency: row.currency, amountMinor: row.amountMinor } }, tx);
  });
}
