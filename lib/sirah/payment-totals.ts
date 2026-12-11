/**
 * Read-only payment reconciliation for the Sīrah admin. Pure helpers shared by
 * the totals endpoint, the payments CSV and the admin list UI.
 *
 * Source of truth: the payment ledger (SirahPaymentEvent). A FIRST or RENEWAL
 * event is written only when a payment is verified (Stripe / PayPal settled,
 * or a bank / JazzCash receipt approved), in the same transaction that marks
 * the order paid, so each one is money actually received. REFUND events are
 * money returned. Amounts are never added across currencies.
 */

export type SirahLedgerLine = {
  orderId: string;
  provider: string;
  kind: string;
  amountMinor: number;
  currency: string;
};

export type SirahMethodTotal = {
  method: string;
  payments: number;
  receivedMinor: number;
  refunds: number;
  refundedMinor: number;
};

export type SirahCurrencyTotal = SirahMethodTotal & {
  currency: string;
  netMinor: number;
  methods: SirahMethodTotal[];
};

export type SirahPaymentTotals = {
  currencies: SirahCurrencyTotal[];
  /** Distinct students (orders) with at least one payment received. */
  students: number;
  /** True when the ledger had more lines than one request reads. */
  truncated: boolean;
  /** The From / To filter applied, echoed back for the panel caption. */
  from: string | null;
  to: string | null;
};

const METHOD_LABELS: Record<string, string> = {
  STRIPE: "Stripe",
  PAYPAL: "PayPal",
  BANK_TRANSFER: "Bank transfer",
  JAZZCASH: "JazzCash",
  NOT_RECORDED: "Not recorded",
};
export const sirahMethodLabel = (method: string) =>
  METHOD_LABELS[method] ||
  method.charAt(0) + method.slice(1).toLowerCase().replaceAll("_", " ");

const METHOD_ORDER = ["JAZZCASH", "BANK_TRANSFER", "STRIPE", "PAYPAL"];
const methodRank = (method: string) => {
  const index = METHOD_ORDER.indexOf(method);
  return index === -1 ? METHOD_ORDER.length : index;
};

const empty = (method: string): SirahMethodTotal => ({
  method,
  payments: 0,
  receivedMinor: 0,
  refunds: 0,
  refundedMinor: 0,
});

/** Group ledger lines by currency, then by payment method. */
export function sumSirahLedger(
  lines: SirahLedgerLine[],
  receivedKinds: readonly string[],
): Pick<SirahPaymentTotals, "currencies" | "students"> {
  const byCurrency = new Map<string, Map<string, SirahMethodTotal>>();
  const students = new Set<string>();
  for (const line of lines) {
    const received = receivedKinds.includes(line.kind);
    if (!received && !["REFUND", "REFUND_PENDING"].includes(line.kind)) continue;
    const methods = byCurrency.get(line.currency) ?? new Map();
    byCurrency.set(line.currency, methods);
    const total = methods.get(line.provider) ?? empty(line.provider);
    methods.set(line.provider, total);
    if (received) {
      total.payments += 1;
      total.receivedMinor += line.amountMinor;
      students.add(line.orderId);
    } else {
      total.refunds += 1;
      total.refundedMinor += line.amountMinor;
    }
  }
  const currencies = [...byCurrency.entries()]
    .map(([currency, methods]): SirahCurrencyTotal => {
      const rows = [...methods.values()].sort(
        (a, b) => methodRank(a.method) - methodRank(b.method) || a.method.localeCompare(b.method),
      );
      const sum = (key: keyof Omit<SirahMethodTotal, "method">) =>
        rows.reduce((acc, row) => acc + row[key], 0);
      const receivedMinor = sum("receivedMinor");
      const refundedMinor = sum("refundedMinor");
      return {
        currency,
        method: "ALL",
        payments: sum("payments"),
        receivedMinor,
        refunds: sum("refunds"),
        refundedMinor,
        netMinor: receivedMinor - refundedMinor,
        methods: rows,
      };
    })
    // Largest number of payments first (PKR for the manual Pakistan flow).
    .sort((a, b) => b.payments - a.payments || a.currency.localeCompare(b.currency));
  return { currencies, students: students.size };
}

/* ---------- Fee-month revenue (Overview) ---------- */

/** One active paying student in the current billing month: their monthly fee
 * in their own currency, whether that month is paid, and any refund recorded
 * against them during the month. */
export type SirahFeeMonthOrder = {
  orderId: string;
  currency: string;
  /** order.method; null when no method was recorded. */
  method: string | null;
  feeMinor: number;
  paid: boolean;
  /** REFUND / REFUND_PENDING ledger amounts recorded in this billing month. */
  refundMinor: number;
};

export type SirahFeeMonthMethod = {
  method: string;
  paidStudents: number;
  /** Paid fees after this month's refunds. */
  collectedMinor: number;
  refundedMinor: number;
  pendingStudents: number;
  outstandingMinor: number;
};

export type SirahFeeMonthCurrency = Omit<SirahFeeMonthMethod, "method"> & {
  currency: string;
  methods: SirahFeeMonthMethod[];
};

/**
 * Revenue booked for one billing month, by currency and then payment method.
 * Paid students contribute their fee less this month's refunds (never below
 * zero, never more than the fee); pending students contribute their fee as
 * outstanding. Currencies are never summed together.
 */
export function sumSirahFeeMonth(orders: SirahFeeMonthOrder[]): SirahFeeMonthCurrency[] {
  const byCurrency = new Map<string, Map<string, SirahFeeMonthMethod>>();
  for (const order of orders) {
    const method = order.method || "NOT_RECORDED";
    const methods = byCurrency.get(order.currency) ?? new Map<string, SirahFeeMonthMethod>();
    byCurrency.set(order.currency, methods);
    const row = methods.get(method) ?? {
      method, paidStudents: 0, collectedMinor: 0, refundedMinor: 0, pendingStudents: 0, outstandingMinor: 0,
    };
    methods.set(method, row);
    const fee = Math.max(0, order.feeMinor);
    if (order.paid) {
      const refund = Math.min(fee, Math.max(0, order.refundMinor));
      row.paidStudents += 1;
      row.collectedMinor += fee - refund;
      row.refundedMinor += refund;
    } else {
      row.pendingStudents += 1;
      row.outstandingMinor += fee;
    }
  }
  return [...byCurrency.entries()]
    .map(([currency, methods]) => {
      const rows = [...methods.values()].sort(
        (a, b) => methodRank(a.method) - methodRank(b.method) || a.method.localeCompare(b.method),
      );
      const sum = (key: keyof Omit<SirahFeeMonthMethod, "method">) =>
        rows.reduce((acc, row) => acc + row[key], 0);
      return {
        currency,
        paidStudents: sum("paidStudents"),
        collectedMinor: sum("collectedMinor"),
        refundedMinor: sum("refundedMinor"),
        pendingStudents: sum("pendingStudents"),
        outstandingMinor: sum("outstandingMinor"),
        methods: rows,
      };
    })
    .sort((a, b) =>
      b.paidStudents + b.pendingStudents - (a.paidStudents + a.pendingStudents) ||
      a.currency.localeCompare(b.currency));
}
