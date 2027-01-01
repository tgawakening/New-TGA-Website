import { addMoney, moneyGroups, type MoneyGroup } from "@/lib/sirah/course-revenue";

/** Outstanding advance per currency: the sum of the append-only ledger (+ given, − reduced). */
export function outstandingAdvances(entries: { currency: string; amountMinor: number }[]): MoneyGroup[] {
  const totals = new Map<string, number>();
  for (const entry of entries) addMoney(totals, entry.currency, entry.amountMinor);
  return moneyGroups(totals).filter(item => item.amountMinor !== 0);
}
