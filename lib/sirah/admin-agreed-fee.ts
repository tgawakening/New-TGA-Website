import { formatSirahMoney } from "./catalog";

/** Display only: preserve the registration amount used by payment actions. */
export function displayAgreedFee(order: {
  amountMinor: number;
  currency: string;
  ledgerFeeMinor: number | null;
  ledgerFeeCurrency: string | null;
  /** Monthly amount of the payment plan, when the registration has one. */
  planMonthlyMinor?: number | null;
}) {
  // The plan is the agreement: ledger and registration totals are not the fee.
  if (order.planMonthlyMinor != null) return `${formatSirahMoney(order.planMonthlyMinor, order.currency).replace(/\.0+$/, "")} / month`;
  if (order.ledgerFeeMinor === null) return formatSirahMoney(order.amountMinor, order.currency);
  if (!order.ledgerFeeCurrency) return "Currency not recorded; set the fee again";
  return formatSirahMoney(order.ledgerFeeMinor, order.ledgerFeeCurrency);
}
