import assert from "node:assert/strict";
import test from "node:test";
import { displayAgreedFee } from "../lib/sirah/admin-agreed-fee";
import { formatSirahMoney } from "../lib/sirah/catalog";

const order = { amountMinor: 3240000, currency: "PKR", ledgerFeeMinor: null, ledgerFeeCurrency: null };
test("displays the recorded ledger fee, including zero, in its own currency", () => {
  assert.equal(displayAgreedFee({ ...order, ledgerFeeMinor: 1500000, ledgerFeeCurrency: "PKR" }), formatSirahMoney(1500000, "PKR"));
  assert.equal(displayAgreedFee({ ...order, ledgerFeeMinor: 0, ledgerFeeCurrency: "USD" }), formatSirahMoney(0, "USD"));
});
test("falls back only when no ledger fee is set and does not guess missing currency", () => {
  assert.equal(displayAgreedFee(order), formatSirahMoney(order.amountMinor, order.currency));
  assert.equal(displayAgreedFee({ ...order, ledgerFeeMinor: 1500000 }), "Currency not recorded; set the fee again");
});

test("a monthly plan shows its monthly amount, never the ledger fee or the registration totals", () => {
  const stale = { amountMinor: 350000, totalMinor: 4200000, currency: "PKR", ledgerFeeMinor: 1200000, ledgerFeeCurrency: "PKR", planMonthlyMinor: 100000 };
  assert.equal(displayAgreedFee(stale).replace(/\s/g, " "), "PKR 1,000 / month");
  assert.equal(displayAgreedFee({ ...stale, planMonthlyMinor: 150050 }).replace(/\s/g, " "), "PKR 1,500.50 / month");
  assert.equal(displayAgreedFee({ ...stale, planMonthlyMinor: 100000, ledgerFeeMinor: null, ledgerFeeCurrency: null }).replace(/\s/g, " "), "PKR 1,000 / month");
  assert.equal(displayAgreedFee({ ...stale, planMonthlyMinor: null }), formatSirahMoney(1200000, "PKR"));
});
