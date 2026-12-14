"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { CurrentCycle, EarlyPay } from "@/lib/sirah/current-cycle";
import { cycleDateLabel } from "@/lib/sirah/billing-cycle";
import { formatSirahMoney, minorToDecimal, type SirahMethod } from "@/lib/sirah/catalog";
import { PAYMENT_SUPPORT_URL } from "@/lib/sirah/support";
import { PaymentMethods } from "@/components/sirah/payment-methods";
import { ManualPaymentFields } from "@/components/sirah/manual-payment-fields";
import { RegistrationStylesProvider } from "@/components/sirah/registration-styles";
import s from "./student-dashboard.module.css";
import p from "./pay-this-month.module.css";

/* "Pay this month" on My account -> Payments & subscription.
 *
 * Which screen shows (due, pending verification, paid) is decided on the
 * server (lib/sirah/current-cycle.ts, app/dashboard/page.tsx). Paying uses the
 * registration flow's own endpoints, unchanged:
 *   - GET  /api/sirah/orders/[id]           live order: revision, terms, methods, accounts
 *   - POST /api/sirah/orders/[id]/evidence  receipt -> AWAITING_REVIEW (admin verifies)
 *   - POST /api/sirah/orders/[id]/billing   card / PayPal billing page (update card)
 * Those endpoints decide whether a payment is accepted; nothing here does. */

export type LiveOrder = {
  id: string;
  reference: string;
  method: string | null;
  revision: number;
  paymentState: string;
  amountMinor: number;
  currency: string;
  methods: SirahMethod[];
  manualEvidenceAllowed: boolean;
  manualAccounts: Array<{ method: string; service: string; holder: string; account: string; iban?: string | null }>;
  paymentSupportUrl: string;
  fullName: string;
  terms: { version: string; earlyServiceRequestText?: string; digitalContentConsentText?: string } | null;
};

const PAYABLE = ["UNPAID", "REJECTED", "FAILED"];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body instanceof FormData ? init?.headers : { "Content-Type": "application/json", ...init?.headers },
  });
  const result = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(result.error || "Please try again.");
  return result;
}

const day = (value: string | null) => (value ? cycleDateLabel(new Date(value)) : null);

export function PayThisMonth({ cycles }: { cycles: CurrentCycle[] }) {
  if (!cycles.length) return null;
  return (
    <RegistrationStylesProvider value={p}>
      {cycles.map((cycle) => (
        <CycleCard key={cycle.orderId} cycle={cycle} />
      ))}
    </RegistrationStylesProvider>
  );
}

function CycleCard({ cycle }: { cycle: CurrentCycle }) {
  const due = cycle.state === "DUE";
  return (
    <section className={`${s.card} ${due ? s.cardAttention : ""}`} aria-labelledby={`pay-${cycle.orderId}`}>
      <p className={s.cardTitle}>Pay this month</p>
      {cycle.state === "DUE" ? (
        <DueCycle cycle={cycle} />
      ) : cycle.state === "PENDING_VERIFICATION" ? (
        <>
          <h2 id={`pay-${cycle.orderId}`} className={s.cardHeading}>
            Payment submitted, pending verification
          </h2>
          <p className={s.muted}>
            We have your receipt for <strong>{cycle.month}</strong> ({formatSirahMoney(cycle.amountMinor, cycle.currency)}). The TGA team
            checks it against the account and confirms it here. You don&rsquo;t need to pay again for this month.
          </p>
        </>
      ) : cycle.state === "PROCESSING" ? (
        <>
          <h2 id={`pay-${cycle.orderId}`} className={s.cardHeading}>
            Your payment is being confirmed
          </h2>
          <p className={s.muted}>The payment provider is still confirming it. This page updates once it is verified.</p>
        </>
      ) : cycle.state === "PAID" ? (
        <>
          <h2 id={`pay-${cycle.orderId}`} className={s.cardHeading}>
            {cycle.month ? `Paid for ${cycle.month}` : "You're paid up"}
          </h2>
          <dl className={s.facts}>
            {cycle.nextDueAt ? (
              <div className={s.fact}>
                <dt>{cycle.autoCharge ? "Next automatic charge" : "Next payment due"}</dt>
                <dd>{day(cycle.nextDueAt)}</dd>
              </div>
            ) : null}
          </dl>
          {cycle.autoCharge ? (
            <p className={s.muted}>
              Your {cycle.method === "PAYPAL" ? "PayPal subscription" : "card"} is charged automatically on that date, so there is
              nothing to pay here.
            </p>
          ) : cycle.earlyPay ? (
            <EarlyPayment orderId={cycle.orderId} earlyPay={cycle.earlyPay} />
          ) : null}
        </>
      ) : cycle.state === "PAID_IN_FULL" ? (
        <h2 id={`pay-${cycle.orderId}`} className={s.cardHeading}>
          Your course is paid in full. Nothing is due this month.
        </h2>
      ) : (
        <h2 id={`pay-${cycle.orderId}`} className={s.cardHeading}>
          All your monthly payments are complete.
        </h2>
      )}
    </section>
  );
}

type DueCycleState = Extract<CurrentCycle, { state: "DUE" }>;

/** Which screen a due month shows once the live order has loaded. The route
 * comes from the server (lib/sirah/current-cycle.ts); the live order is
 * re-checked so a form is only offered while the evidence endpoint would
 * accept it (submitSirahEvidence: manual method, locked terms, UNPAID /
 * REJECTED / FAILED). UNAVAILABLE only when the order changed after the page
 * was built. */
export function dueScreen(route: DueCycleState["route"], order: Pick<LiveOrder, "paymentState" | "manualEvidenceAllowed" | "method">) {
  if (route === "CARD_UPDATE") return "CARD_UPDATE" as const;
  if (route === "SUPPORT") return "SUPPORT" as const;
  if (PAYABLE.includes(order.paymentState) && order.manualEvidenceAllowed && order.method) return "UPLOAD" as const;
  return "UNAVAILABLE" as const;
}

function DueCycle({ cycle }: { cycle: DueCycleState }) {
  const { order, loadError } = useLiveOrder(cycle.orderId);
  return <DueCycleView cycle={cycle} order={order} loadError={loadError} />;
}

/** The due month, given the live order (exported for tests). */
export function DueCycleView({ cycle, order, loadError }: { cycle: DueCycleState; order: LiveOrder | null; loadError: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = formatSirahMoney(cycle.amountMinor, cycle.currency);

  async function openBilling() {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ url: string }>(`/api/sirah/orders/${encodeURIComponent(order.id)}/billing`, {
        method: "POST",
        body: JSON.stringify({ action: "PORTAL", revision: order.revision }),
      });
      window.location.href = result.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open the billing page.");
      setBusy(false);
    }
  }

  const screen = order ? dueScreen(cycle.route, order) : null;

  return (
    <>
      <h2 id={`pay-${cycle.orderId}`} className={s.cardHeading}>
        {amount} due for {cycle.month}
      </h2>
      <dl className={s.facts}>
        <div className={s.fact}>
          <dt>Amount due</dt>
          <dd>{amount}</dd>
        </div>
        {cycle.dueAt ? (
          <div className={s.fact}>
            <dt>Due date</dt>
            <dd>{day(cycle.dueAt)}</dd>
          </div>
        ) : null}
        {cycle.graceEndsAt && !cycle.paused ? (
          <div className={s.fact}>
            <dt>Access continues until</dt>
            <dd>the end of {cycleDateLabel(new Date(new Date(cycle.graceEndsAt).getTime() - 1))}</dd>
          </div>
        ) : null}
      </dl>
      {cycle.paused ? <p className={s.muted}>Your access is paused until this payment is verified.</p> : null}
      {cycle.rejected ? <p className={s.muted}>Your last receipt for this month could not be verified. Please submit it again.</p> : null}

      {loadError ? (
        <p className={s.noticeError} role="alert">
          {loadError}
        </p>
      ) : !order ? (
        <p className={s.muted}>Loading your payment options…</p>
      ) : screen === "CARD_UPDATE" ? (
        <>
          <p className={s.muted}>
            Your automatic {cycle.method === "PAYPAL" ? "PayPal" : "card"} payment for {cycle.month} didn&rsquo;t go through. It is retried
            on your existing subscription, so there is no separate payment to make here. Update your payment details so the retry
            succeeds.
          </p>
          <div className={`${s.actions} ${s.cardActions}`}>
            <button type="button" className={s.btn} onClick={openBilling} disabled={busy}>
              {busy ? "Opening…" : cycle.method === "PAYPAL" ? "Manage PayPal payments" : "Update your card"}
            </button>
          </div>
        </>
      ) : screen === "SUPPORT" ? (
        <>
          <ManualAccounts order={order} />
          <p className={s.muted}>
            Your monthly payments are recorded by the TGA team. After paying, send your receipt and your reference{" "}
            <strong>{order.reference}</strong> to payment support.
          </p>
          <div className={`${s.actions} ${s.cardActions}`}>
            <a href={order.paymentSupportUrl || PAYMENT_SUPPORT_URL} target="_blank" rel="noopener noreferrer" className={s.btn}>
              Send your receipt on WhatsApp
            </a>
          </div>
        </>
      ) : screen === "UPLOAD" ? (
        <ManualReceiptForm order={order} month={cycle.month} />
      ) : (
        <p className={s.muted}>
          This payment can&rsquo;t be taken here right now. Reload the page, or contact{" "}
          <a href={order.paymentSupportUrl || PAYMENT_SUPPORT_URL} target="_blank" rel="noopener noreferrer">
            payment support
          </a>
          .
        </p>
      )}
      {error ? (
        <p className={s.noticeError} role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** The live order for one of the student's orders (revision, terms, methods,
 * accounts), from the same endpoint the registration page reads. */
function useLiveOrder(orderId: string, enabled = true) {
  const [order, setOrder] = useState<LiveOrder | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<{ order: LiveOrder }>(`/api/sirah/orders/${encodeURIComponent(orderId)}`)
      .then((result) => live && setOrder(result.order))
      .catch((err: unknown) => live && setLoadError(err instanceof Error ? err.message : "Could not load your payment details."));
    return () => {
      live = false;
    };
  }, [orderId, enabled]);
  return { order, loadError };
}

/** Paid now, next cycle close: offer to send its receipt before the due date.
 * The server decides again whether it is accepted (submitSirahEvidence). */
function EarlyPayment({ orderId, earlyPay }: { orderId: string; earlyPay: EarlyPay }) {
  const [open, setOpen] = useState(false);
  const { order, loadError } = useLiveOrder(orderId, open);
  const month = earlyPay.upcomingMonth;
  if (!open)
    return (
      <>
        <p className={s.muted}>You can send your payment for {month} now, before it is due.</p>
        <div className={`${s.actions} ${s.cardActions}`}>
          <button type="button" className={s.btn} onClick={() => setOpen(true)}>
            Pay {month} now
          </button>
        </div>
      </>
    );
  if (loadError)
    return (
      <p className={s.noticeError} role="alert">
        {loadError}
      </p>
    );
  if (!order) return <p className={s.muted}>Loading your payment options…</p>;
  if (order.paymentState !== "PAID" || !order.manualEvidenceAllowed || !order.method)
    return (
      <p className={s.muted}>
        This payment can&rsquo;t be taken here right now. Reload the page, or contact{" "}
        <a href={order.paymentSupportUrl || PAYMENT_SUPPORT_URL} target="_blank" rel="noopener noreferrer">
          payment support
        </a>
        .
      </p>
    );
  return <ManualReceiptForm order={order} month={month} cycleDueAt={earlyPay.upcomingDueAt} />;
}

/** The request the upload form sends: the receipt and its details to the
 * existing evidence endpoint (submitSirahEvidence), which holds it for staff
 * review (AWAITING_REVIEW) and records no money. Exported for tests. */
export function evidenceRequest(
  order: Pick<LiveOrder, "id" | "revision" | "method" | "terms">,
  data: FormData,
  consents: { earlyService: boolean; digitalContent: boolean },
  cycleDueAt?: string,
) {
  data.set(
    "details",
    JSON.stringify({
      revision: order.revision,
      method: order.method,
      route: "UPLOAD",
      payerName: data.get("payerName"),
      senderAccount: data.get("senderAccount"),
      transactionReference: data.get("transactionReference") || undefined,
      paymentDate: data.get("paymentDate") || undefined,
      amount: data.get("amount") || undefined,
      note: data.get("note") || undefined,
      ...(cycleDueAt ? { cycleDueAt } : {}),
    }),
  );
  data.set("acceptedTermsVersion", order.terms?.version || "");
  data.set("earlyServiceRequested", String(consents.earlyService));
  data.set("digitalContentConsented", String(consents.digitalContent));
  return { url: `/api/sirah/orders/${encodeURIComponent(order.id)}/evidence`, init: { method: "POST", body: data } satisfies RequestInit };
}

/** Bank transfer / JazzCash receipt for one month: the due cycle (no
 * cycleDueAt) or, early, the next cycle the card named (cycleDueAt). */
function ManualReceiptForm({ order, month, cycleDueAt }: { order: LiveOrder; month: string; cycleDueAt?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [earlyService, setEarlyService] = useState(false);
  const [digitalContent, setDigitalContent] = useState(false);

  async function submitReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!order || busy) return;
    const terms = order.terms;
    if (!confirmed || (terms?.earlyServiceRequestText && !earlyService) || (terms?.digitalContentConsentText && !digitalContent)) {
      setError("Please tick each confirmation above before submitting.");
      return;
    }
    const data = new FormData(event.currentTarget);
    const receipt = data.get("receiptToken");
    if (typeof receipt !== "string" || !receipt) {
      setError("Please attach your payment receipt to continue.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const request = evidenceRequest(order, data, { earlyService, digitalContent }, cycleDueAt);
      const result = await api<{ message: string }>(request.url, request.init);
      setMessage(result.message);
      // The server now holds this cycle as pending verification; re-read it.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your receipt could not be submitted.");
      setBusy(false);
    }
  }

  if (message)
    return (
      <p className={s.notice} role="status">
        {message}
      </p>
    );

  return (
    <form onSubmit={submitReceipt} className={p.form}>
      {order.methods.includes(order.method as SirahMethod) ? (
        <PaymentMethods methods={order.methods.filter((method) => method === order.method)} value={order.method as SirahMethod} onChange={() => {}} />
      ) : null}
      <ManualAccounts order={order} />
      <p className={s.muted}>
        Put <strong>SIRAH BEYOND CHRONOLOGY {order.reference}</strong> in the payment remarks, then upload your receipt below. The team
        verifies it before it counts as paid.
      </p>
      <ManualPaymentFields orderId={order.id} payerName={order.fullName} amount={minorToDecimal(order.amountMinor, order.currency)} />
      <label className={p.note}>
        Notes, if needed
        <textarea name="note" maxLength={1500} />
      </label>
      {order.terms?.earlyServiceRequestText ? (
        <label className={p.check}>
          <input type="checkbox" checked={earlyService} onChange={(event) => setEarlyService(event.target.checked)} />
          <span>{order.terms.earlyServiceRequestText}</span>
        </label>
      ) : null}
      {order.terms?.digitalContentConsentText ? (
        <label className={p.check}>
          <input type="checkbox" checked={digitalContent} onChange={(event) => setDigitalContent(event.target.checked)} />
          <span>{order.terms.digitalContentConsentText}</span>
        </label>
      ) : null}
      <label className={p.check}>
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <span>
          I paid {formatSirahMoney(order.amountMinor, order.currency)} for {month} under my registration&rsquo;s payment terms
          (version {order.terms?.version}).
        </span>
      </label>
      {error ? (
        <p className={s.noticeError} role="alert">
          {error}
        </p>
      ) : null}
      <div className={s.actions}>
        <button type="submit" className={s.btn} disabled={busy}>
          {busy ? "Submitting…" : "Submit receipt for verification"}
        </button>
      </div>
    </form>
  );
}

/** The transfer accounts for the order's method, from the same server list the
 * registration page shows (publicSirahOrder().manualAccounts): bank transfer,
 * JazzCash or EasyPaisa, each its own card. */
function ManualAccounts({ order }: { order: LiveOrder }) {
  const [copied, setCopied] = useState<string | null>(null);
  const accounts = order.manualAccounts.filter((account) => !order.method || account.method === order.method);
  if (!accounts.length) return null;
  return (
    <div className={p.accounts}>
      {accounts.map((account) => (
        <dl key={account.method} className={p.account}>
          <p className={p.accountTitle}>{account.service}</p>
          {(
            [
              ["Account holder", account.holder],
              ["Account number", account.account],
              ...(account.iban ? [["IBAN", account.iban]] : []),
            ] as Array<[string, string]>
          ).map(([label, value]) => (
            <div key={label} className={p.accountRow}>
              <dt>{label}</dt>
              <dd>
                <span>{value}</span>
                <button
                  type="button"
                  className={p.copy}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(value)
                      .then(() => setCopied(value))
                      .catch(() => setCopied(null))
                  }
                >
                  {copied === value ? "Copied" : "Copy"}
                </button>
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  );
}
