"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { adminPaymentLinkSettings } from "@/services/sirah-payment-link.service";
import { fillPaymentLinkMessage, PAYMENT_LINK_MESSAGE_MAX } from "@/lib/sirah/payment-link";
import styles from "./admin-manual-payment.module.css";

type Settings = Awaited<ReturnType<typeof adminPaymentLinkSettings>>;
const ENDPOINT = "/api/admin/sirah/payment-link/message";
const SAMPLE = { name: "Aisha Khan", month: "January", link: "https://…/seerah/pay/…" };

async function read(response: Response): Promise<Settings> {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Please try again.");
  return result;
}

/** Course settings: the WhatsApp message that carries a student's payment link. */
export function SirahAdminPaymentLinkMessage() {
  const [form, setForm] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(ENDPOINT, { signal: controller.signal, cache: "no-store" })
      .then(read)
      .then(setForm)
      .catch((cause) => {
        if (cause.name !== "AbortError") setError(cause.message);
      });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setForm(await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: form.revision, message: form.message, cardMessage: form.cardMessage }),
      }).then(read));
      setMessage("Saved. Reload the Students page to use the new wording.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the message.");
    } finally {
      setBusy(false);
    }
  }

  const field = (key: "message" | "cardMessage", label: string) => (
    <label>
      {label}
      <textarea value={form![key]} onChange={(event) => setForm({ ...form!, [key]: event.target.value })} required maxLength={PAYMENT_LINK_MESSAGE_MAX} rows={5} />
      <small>Example: {fillPaymentLinkMessage(form![key], SAMPLE)}</small>
    </label>
  );

  return (
    <div className={styles.wrap}>
      <div>
        <h2>WhatsApp payment link message</h2>
        <p>Filled in for you when you choose &quot;Send payment link (WhatsApp)&quot; on a student. Use {"{name}"}, {"{month}"} (the current fee month) and {"{link}"} (the student&apos;s own payment page).</p>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!form ? (
        !error && <p>Loading…</p>
      ) : (
        <form className={styles.form} onSubmit={save}>
          {field("message", "Message to students who pay manually")}
          {field("cardMessage", "Message to students who pay by card or PayPal")}
          <button type="submit" className="ga-admin-primary-btn" disabled={busy}>{busy ? "Saving…" : "Save message"}</button>
          {message && <p role="status">{message}</p>}
          {form.updatedAt && <small>Last saved {new Date(form.updatedAt).toLocaleString("en-GB")} by {form.updatedBy}</small>}
        </form>
      )}
    </div>
  );
}
