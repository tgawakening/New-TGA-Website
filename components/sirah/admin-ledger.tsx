"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import styles from "./admin-ledger.module.css";
import { DirectUpload } from "./uploads/direct-upload";
import { formatSirahMoney, minorToDecimal } from "@/lib/sirah/catalog";
import type { BillingCycle } from "@/lib/sirah/billing-cycle";
import { AdminPaymentPlan, type PaymentPlan } from "./admin-payment-plan";

type CreditState = { paidCount: number; paidMinor: number; nextBillingAt: string | null; accessEndsAt: string | null };
type MonthlyCredit = { currency: string; agreedMinor: number; method: string | null; blocker: string | null; before: CreditState; after: CreditState | null };
const day = (value: string | null) => (value ? value.slice(0, 10) : "none");
type CardSubscription = { monthlyMinor: number; months: string[] };
type Ledger = { cardSubscription: CardSubscription | null; monthlyCredit: MonthlyCredit | null; cycle: BillingCycle; paymentPlan: PaymentPlan | null; settlements: { id: string; currency: string; amountMinor: number }[]; currency: string; ledgerFeeMinor: number | null; ledgerFeeCurrency: string | null; agreement: { filename: string } | null; ledgerPayments: { id: string; periodId: string | null; amountMinor: number; currency: string; method: string; receivedAt: string; note: string | null }[] };
export function AdminLedger({ id, orderPlan, canEdit, canRemovePayment, onFeeSaved, onPlanSaved, onPaymentRemoved }: { id: string; orderPlan?: string | null; canEdit: boolean; canRemovePayment: boolean; onPaymentRemoved?: () => void; onFeeSaved?: (fee: { ledgerFeeMinor: number | null; ledgerFeeCurrency: string | null }) => void; onPlanSaved?: (planMonthlyMinor: number | null) => void }) {
  const [data, setData] = useState<Ledger | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastAction, setLastAction] = useState("");
  // The parent refreshes the student after a credit, which remounts this
  // ledger: the confirmation is carried across in session storage.
  const noticeKey = `sirah-ledger-notice:${id}`;
  const [notice, setNotice] = useState("");
  useEffect(() => { const saved = sessionStorage.getItem(noticeKey); if (saved) { sessionStorage.removeItem(noticeKey); setNotice(saved); } }, [noticeKey]);
  const [linkAmount, setLinkAmount] = useState("");
  const [link, setLink] = useState<{ url: string; amountMinor: number; currency: string; expiresAt: string } | null>(null);
  const load = useCallback(async () => {
    const response = await fetch(`/api/admin/sirah/ledger?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to load balance.");
    setData(result);
    return result as Ledger;
  }, [id]);
  useEffect(() => { void load().catch((e) => setError(e.message)); }, [load]);
  async function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const form = event.currentTarget, values = new FormData(form);
    setBusy(true); setError(""); setNotice(""); setLastAction(action);
    try {
      const response = await fetch(action === "agreement" ? "/api/admin/sirah/agreement" : "/api/admin/sirah/ledger", action === "agreement" ? { method: "POST", body: values } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, amount: values.get("amount"), method: values.get("method"), date: values.get("date"), note: values.get("note"), periodMonth: values.get("periodMonth"), reference: values.get("reference") }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save.");
      form.reset(); const updated = await load();
      if (result.credited) {
        const message = `Month credited. Paid months ${result.credited.before.paidCount} → ${result.credited.after.paidCount}; next billing ${day(result.credited.before.nextBillingAt)} → ${day(result.credited.after.nextBillingAt)}.`;
        setNotice(message); sessionStorage.setItem(noticeKey, message); onPaymentRemoved?.();
      }
      if (result.cardCharge) setNotice(result.cardCharge);
      if (action === "fee") onFeeSaved?.({ ledgerFeeMinor: updated.ledgerFeeMinor, ledgerFeeCurrency: updated.ledgerFeeCurrency });
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save."); } finally { setBusy(false); }
  }
  async function removePayment(payment: Ledger["ledgerPayments"][number]) {
    if (!window.confirm(`Remove the ${formatSirahMoney(payment.amountMinor, payment.currency)} ${payment.method} ledger payment dated ${payment.receivedAt.slice(0, 10)}? This cannot be undone.`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/sirah/ledger", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "removePayment", paymentId: payment.id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to remove payment.");
      if (result.cardCharge) { setNotice(result.cardCharge); sessionStorage.setItem(noticeKey, result.cardCharge); }
      await load(); onPaymentRemoved?.();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to remove payment."); } finally { setBusy(false); }
  }
  async function correctPeriod(event: FormEvent<HTMLFormElement>, payment: Ledger["ledgerPayments"][number]) {
    event.preventDefault();
    const form = event.currentTarget, values = new FormData(form);
    const target = String(values.get("periodMonth") || "");
    if (!window.confirm(`Move the existing ${formatSirahMoney(payment.amountMinor, payment.currency)} payment to ${target}? No new payment will be recorded. This can change course access.`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/sirah/ledger", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "correctPeriod", paymentId: payment.id, fromPeriodId: payment.periodId, periodMonth: target, reason: values.get("reason") }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to correct the period.");
      if (result.cardCharge) setNotice(result.cardCharge);
      const updated = await load(); onPlanSaved?.(updated.paymentPlan?.currentMonthlyMinor ?? null);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to correct the period."); } finally { setBusy(false); }
  }
  async function generateLink() {
    setBusy(true); setError(""); setLink(null);
    try {
      const response = await fetch("/api/admin/sirah/settlement", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, amount: linkAmount }) });
      const result = await response.json();
      if (!response.ok) { await load(); throw new Error(result.error || "Unable to create link."); }
      setLink(result);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to create link."); } finally { setBusy(false); }
  }
  const currencyMismatch = !!data && ((data.ledgerFeeMinor !== null && data.ledgerFeeCurrency !== data.currency) || data.ledgerPayments.some((payment) => payment.currency !== data.currency));
  const received = data?.ledgerPayments.filter((payment) => payment.currency === data.currency).reduce((sum, payment) => sum + payment.amountMinor, 0) ?? 0;
  return <section className={styles.ledger}>
    <h4>Payments &amp; balance</h4>
    {error && <p role="alert">{error}</p>}
    {notice && !data?.monthlyCredit && <p role="status">{notice}</p>}
    {!data ? <p>Loading balance?</p> : <>
      <div className={styles.summary}>{!data.paymentPlan && <p>Course fee: {data.ledgerFeeMinor === null ? "Not set" : data.ledgerFeeCurrency ? formatSirahMoney(data.ledgerFeeMinor, data.ledgerFeeCurrency) : "Currency not recorded; set the fee again"}</p>}
      <p>Total received (ledger, {data.currency}): {formatSirahMoney(received, data.currency)}</p>
      {currencyMismatch && <p role="alert">The course fee or ledger entries have a different or unknown currency. Reconcile them before relying on the balance or generating a new link.</p>}
      {!data.paymentPlan && <p>Outstanding: {data.ledgerFeeMinor === null ? "Set the course fee first" : currencyMismatch ? "Unavailable: currencies differ" : formatSirahMoney(Math.max(0, data.ledgerFeeMinor - received), data.currency)}</p>}
      </div><p className={styles.hint}>Existing payment records are separate; enter previously received payments here once.</p>
      <AdminPaymentPlan id={id} orderPlan={orderPlan} currency={data.currency} plan={data.paymentPlan} unlinkedPayments={data.ledgerPayments.filter(payment => !payment.periodId)} canEdit={canEdit} cycle={data.cycle} reload={load} onSaved={onPlanSaved} />
      {canEdit && <>
        {!data.paymentPlan && <>
        <div className={styles.linkSection}><label>Link amount ({data.currency}; leave blank for the full balance) <input type="number" min="0" step="any" value={linkAmount} onChange={event => setLinkAmount(event.target.value)} /></label>{" "}
        <button type="button" disabled={busy || (!data.settlements.length && (currencyMismatch || data.ledgerFeeMinor === null || data.ledgerFeeMinor <= received))} onClick={() => void generateLink()}>Generate balance payment link</button>
        </div>{link && <p>Card link for {formatSirahMoney(link.amountMinor, link.currency)} (expires {new Date(link.expiresAt).toLocaleString()}): <a href={link.url} target="_blank" rel="noreferrer">Open payment link</a> <button type="button" onClick={() => void navigator.clipboard.writeText(link.url)}>Copy link</button></p>}
        <p>While a balance link is open, fee and manual payment changes are locked. Generate the link again to retrieve or reconcile it. An existing link keeps its original amount.</p>
        <form className={styles.feeForm} onSubmit={(event) => void submit(event, "fee")}><label>Course fee ({data.currency}) <input name="amount" type="number" min="0" step="any" defaultValue={data.ledgerFeeMinor === null || data.ledgerFeeCurrency !== data.currency ? "" : minorToDecimal(data.ledgerFeeMinor, data.currency)} required /></label> <button disabled={busy}>Save fee</button></form>
        </>}
        {data.monthlyCredit ? <form className={styles.paymentForm} onSubmit={(event) => void submit(event, "payment")}>
          <h5>Credit received monthly payment</h5>
          <p>This student pays an agreed {formatSirahMoney(data.monthlyCredit.agreedMinor, data.monthlyCredit.currency)} a month in the app. Use this for a month they paid outside it (WhatsApp, bank). It counts the month exactly as approving their receipt would; no ledger row is added.</p>
          <p>Paid months: {data.monthlyCredit.before.paidCount} of 12. Next billing: {day(data.monthlyCredit.before.nextBillingAt)}{data.monthlyCredit.after && <> → after this credit {day(data.monthlyCredit.after.nextBillingAt)} (access to {day(data.monthlyCredit.after.accessEndsAt)})</>}.</p>
          {data.monthlyCredit.blocker && <p role="alert">Cannot credit a month: {data.monthlyCredit.blocker}</p>}
          <input type="hidden" name="amount" value={minorToDecimal(data.monthlyCredit.agreedMinor, data.monthlyCredit.currency)} />
          <label>Transaction reference <input name="reference" minLength={3} maxLength={100} required /></label>{" "}
          <label>Received via <select name="method" required defaultValue={data.monthlyCredit.method === "BANK_TRANSFER" ? "BANK" : data.monthlyCredit.method ?? "JAZZCASH"}><option value="JAZZCASH">JazzCash</option><option value="BANK">Bank</option><option value="EASYPAISA">EasyPaisa</option><option value="CASH">Cash</option><option value="OTHER">Other</option></select></label>{" "}
          <label>Date received <input name="date" type="date" required /></label>{" "}
          <label>Note <input name="note" maxLength={1000} /></label>{" "}<button disabled={busy || !!data.monthlyCredit.blocker}>Credit {formatSirahMoney(data.monthlyCredit.agreedMinor, data.monthlyCredit.currency)}</button>
          {lastAction === "payment" && error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
        </form> : <form className={styles.paymentForm} onSubmit={(event) => void submit(event, "payment")}>
          <h5>Record received payment</h5>
          {data.paymentPlan && <label>Payment period<select name="periodMonth" defaultValue={data.paymentPlan.periods.find(period => period.status !== "PAID")?.periodMonth ?? ""} required><option value="" disabled>Choose period</option>{data.paymentPlan.periods.filter(period => period.status !== "PAID").map(period => <option key={period.periodMonth} value={period.periodMonth}>{period.periodMonth} — {period.status.toLowerCase()}</option>)}</select></label>}
          {data.cardSubscription && <p className={styles.planHint}>This student has an active card subscription ({formatSirahMoney(data.cardSubscription.monthlyMinor, data.currency)} a month). {data.paymentPlan ? "When this payment completes the period," : "When you choose the month this payment covers,"} the card&apos;s next charge is moved past that month so they are not charged twice. Nothing is refunded or charged.</p>}
          {data.cardSubscription && !data.paymentPlan && <label>Month covered <select name="periodMonth" defaultValue="" required><option value="" disabled>Choose month</option>{data.cardSubscription.months.map(month => <option key={month} value={month}>{month}</option>)}<option value="NONE">Not for a monthly fee</option></select></label>}
          <label>Amount ({data.currency}) <input name="amount" type="number" min="0" step="any" required /></label>{" "}
          <label>Method <select name="method" required><option value="JAZZCASH">JazzCash</option><option value="BANK">Bank</option><option value="EASYPAISA">EasyPaisa</option><option value="CASH">Cash</option><option value="STRIPE">Stripe</option><option value="OTHER">Other</option></select></label>{" "}
          <label>Date <input name="date" type="date" required /></label>{" "}
          <label>Note <input name="note" maxLength={1000} /></label>{" "}<button disabled={busy || (!!data.paymentPlan && !data.paymentPlan.periods.some(period => period.status !== "PAID"))}>Record payment</button>
          {lastAction === "payment" && error && <p role="alert">{error}</p>}
        </form>}
        {!data.agreement && <form className={styles.agreementForm} onSubmit={(event) => void submit(event, "agreement")}><h5>Signed agreement</h5><input type="hidden" name="id" value={id} /><DirectUpload purpose="agreement" scope={id} required /> <button disabled={busy}>Upload PDF</button></form>}
      </>}
      {data.agreement && <p><a href={`/api/admin/sirah/agreement?id=${encodeURIComponent(id)}`}>Download agreement: {data.agreement.filename}</a></p>}
      {data.ledgerPayments.length > 0 && <ul>{data.ledgerPayments.map((payment) => <li key={payment.id}>{payment.receivedAt.slice(0, 10)} ? {formatSirahMoney(payment.amountMinor, payment.currency)} ? {payment.method}{payment.note && ` ? ${payment.note}`}{canRemovePayment && <> <button type="button" disabled={busy} onClick={() => void removePayment(payment)}>Remove payment</button></>}{canRemovePayment && payment.periodId && data.paymentPlan && <details><summary>Correct payment period</summary><form onSubmit={event => void correctPeriod(event, payment)}><p>Currently assigned to {data.paymentPlan.periods.find(period => period.id === payment.periodId)?.periodMonth || "an unknown period"}. This moves the existing payment and records the reason.</p><label>Correct period <select name="periodMonth" required defaultValue=""><option value="" disabled>Choose period</option>{data.paymentPlan.periods.filter(period => period.id !== payment.periodId && period.amountMinor - period.paidMinor >= payment.amountMinor).map(period => <option key={period.periodMonth} value={period.periodMonth}>{period.periodMonth}</option>)}</select></label><label>Reason <input name="reason" minLength={5} maxLength={1000} required /></label><button disabled={busy}>Move payment</button></form></details>}</li>)}</ul>}
    </>}
  </section>;
}
