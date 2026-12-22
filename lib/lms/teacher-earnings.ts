import { addMoney, moneyGroups, type MoneyGroup } from "@/lib/sirah/course-revenue";

/** The default share, in percent (70 = 70%), when a host has no agreed share stored (ZoomHost.revenueSharePercent is null). */
export const DEFAULT_REVENUE_SHARE_PERCENT = 70;
/** The Sīrah course's default share: the same constant. */
export const SIRAH_TEACHER_SHARE_PERCENT = DEFAULT_REVENUE_SHARE_PERCENT;

/** The host's stored share (Prisma Decimal, number or string), or the course default. */
export function resolveSharePercent(stored: { toString(): string } | number | string | null | undefined) {
  if (stored === null || stored === undefined) return SIRAH_TEACHER_SHARE_PERCENT;
  const value = Number(stored.toString());
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : SIRAH_TEACHER_SHARE_PERCENT;
}

/** A share entered by an admin: 0 to 100, at most two decimal places (DECIMAL(5,2)). Empty means "use the default". */
export function parseSharePercent(input: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const text = input.trim();
  if (!text) return { ok: true, value: null };
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return { ok: false, error: "Enter a share between 0 and 100, with up to two decimals." };
  const value = Number(text);
  if (value < 0 || value > 100) return { ok: false, error: "Enter a share between 0 and 100, with up to two decimals." };
  return { ok: true, value: value.toFixed(2) };
}

/** Outstanding advance per currency: the sum of the append-only ledger (+ given, − reduced). */
export function outstandingAdvances(entries: { currency: string; amountMinor: number }[]): MoneyGroup[] {
  const totals = new Map<string, number>();
  for (const entry of entries) addMoney(totals, entry.currency, entry.amountMinor);
  return moneyGroups(totals).filter(item => item.amountMinor !== 0);
}
