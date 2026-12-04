import { currencyScale } from "@/lib/sirah/catalog";

/* Money for display, by each currency's minor-unit exponent. Display only:
 * nothing here is used to charge, compare or store an amount.
 *
 * Two storage conventions exist side by side:
 *  - Sīrah orders, and the Registration/Payment rows the Sīrah confirmation
 *    writes for them, store every currency in minor units (PKR 3,500.00 is
 *    350000), scaled by currencyScale().
 *  - Older (pre-Sīrah) registrations store GBP in pence and every other
 *    currency in whole units (lib/pricing.ts; the same rule as legacyMinor in
 *    services/course-revenue.service.ts). */

/** Methods confirmed by hand (no card or PayPal charge behind them). */
const MANUAL_METHODS = new Set(["BANK_TRANSFER", "JAZZCASH", "CASH", "OTHER", "MANUAL"]);

/** "PKR 3,500", "£29.99": minor units in, whole amounts shown without decimals. */
export function formatMinorMoney(minor: number, currency: string) {
  const code = (currency || "").trim().toUpperCase();
  if (!Number.isFinite(minor) || !/^[A-Z]{3}$/.test(code)) return "Amount unavailable";
  const scale = currencyScale(code);
  const value = minor / 10 ** scale;
  const whole = Number.isInteger(value);
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: code,
      minimumFractionDigits: whole ? 0 : scale,
      maximumFractionDigits: scale,
    }).format(value);
  } catch {
    return `${code} ${value.toLocaleString("en-GB", { minimumFractionDigits: whole ? 0 : scale, maximumFractionDigits: scale })}`;
  }
}

/** An older registration's stored amount, in minor units. */
export function storedToMinor(amount: number, currency: string, storedInMinor: boolean) {
  const code = (currency || "").trim().toUpperCase();
  return storedInMinor || code === "GBP" ? amount : amount * 10 ** currencyScale(code);
}

/** One payment line: its own currency, never a default; "/ month" for a
 * monthly plan; a zero-amount manual enrolment says so instead of "0.00". */
export function paymentLineLabel(input: { amount: number; currency: string; storedInMinor: boolean; monthly: boolean; method?: string | null }) {
  if (input.amount === 0 && MANUAL_METHODS.has((input.method || "").toUpperCase())) return "Manual enrolment";
  const text = formatMinorMoney(storedToMinor(input.amount, input.currency, input.storedInMinor), input.currency);
  return input.monthly ? `${text} / month` : text;
}
