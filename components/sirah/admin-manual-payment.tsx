"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { adminManualPaymentSettings } from "@/services/sirah-manual-payment.service";
import { ManualAccount } from "./manual-account";
import { NoticeMarquee } from "./manual-notice-banner";
import styles from "./admin-manual-payment.module.css";

type Settings = Awaited<ReturnType<typeof adminManualPaymentSettings>> & { shownToStudents: boolean };
const ENDPOINT = "/api/admin/sirah/manual-payment";

async function read(response: Response): Promise<Settings> {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Please try again.");
  return result;
}

/** Course settings: the bank account, QR code and notice manual payers see. */
export function SirahAdminManualPayment() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [removeQr, setRemoveQr] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  function show(settings: Settings) {
    setSaved(settings);
    setForm(settings);
    setRemoveQr(false);
    setFileKey((key) => key + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    fetch(ENDPOINT, { signal: controller.signal, cache: "no-store" })
      .then(read)
      .then(show)
      .catch((cause) => {
        if (cause.name !== "AbortError") setError(cause.message);
      });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const file = new FormData(event.currentTarget).get("qr");
    const data = new FormData();
    data.set("details", JSON.stringify({
      revision: form.revision, bankName: form.bankName, accountTitle: form.accountTitle, accountNumber: form.accountNumber,
      iban: form.iban, noticeText: form.noticeText, bannerEnabled: form.bannerEnabled,
    }));
    if (file instanceof File && file.size) data.set("qr", file);
    else if (removeQr) data.set("removeQr", "true");
    setBusy(true);
    setError("");
    setMessage("");
    try {
      show(await fetch(ENDPOINT, { method: "POST", body: data }).then(read));
      setMessage("Saved. Students see the new account details now; the banner can take a minute to change.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the settings.");
    } finally {
      setBusy(false);
    }
  }

  const text = (key: "bankName" | "accountTitle" | "accountNumber" | "iban", label: string, hint?: string) => (
    <label>
      {label}
      <input
        value={form![key]}
        onChange={(event) => setForm({ ...form!, [key]: event.target.value })}
        required={key !== "iban"}
        maxLength={key === "iban" ? 60 : key === "accountNumber" ? 40 : 120}
        autoComplete="off"
        spellCheck={false}
      />
      {hint ? <small>{hint}</small> : null}
    </label>
  );

  return (
    <div className={styles.wrap}>
      <div>
        <h2>Manual payment account</h2>
        <p>Students who pay manually see this bank account, the QR code and the notice. Receipts are still approved by your team one by one.</p>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!form || !saved ? (
        !error && <p>Loading…</p>
      ) : (
        <>
          {!saved.revision && <p className={styles.warn} role="status">No account has been saved yet, so students are told to contact payment support.</p>}
          {!saved.shownToStudents && <p className={styles.warn} role="status">Bank transfer is switched off on the server (SIRAH_BANK_TRANSFER_VERIFIED or SIRAH_MANUAL_ACCOUNTS_VERIFIED), so registration and dashboard pages will not offer it until that is turned on.</p>}
          <form className={styles.form} onSubmit={save}>
            <div className={styles.grid}>
              {text("bankName", "Bank name")}
              {text("accountTitle", "Account title")}
              {text("accountNumber", "Account number")}
              {text("iban", "IBAN", "Optional. Checked for typing mistakes when you save.")}
            </div>
            <label>
              QR code image
              <input key={fileKey} type="file" name="qr" accept="image/png,image/jpeg,image/webp" onChange={() => setRemoveQr(false)} />
              <small>PNG, JPG or WebP, up to 1 MB. {saved.qrUrl ? "Choosing a file replaces the current QR code." : "No QR code is saved."}</small>
            </label>
            {saved.qrUrl && (
              <label className={styles.check}>
                <input type="checkbox" checked={removeQr} onChange={(event) => setRemoveQr(event.target.checked)} />
                Remove the current QR code
              </label>
            )}
            <label>
              Notice to students
              <textarea value={form.noticeText} onChange={(event) => setForm({ ...form, noticeText: event.target.value })} required maxLength={1000} rows={5} />
              <small>Always shown beside the account details. It also scrolls across the student pages when the banner is on.</small>
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={form.bannerEnabled} onChange={(event) => setForm({ ...form, bannerEnabled: event.target.checked })} />
              Show the notice as a scrolling banner on student pages
            </label>
            <button type="submit" className="ga-admin-primary-btn" disabled={busy}>{busy ? "Saving…" : "Save manual payment settings"}</button>
            {message && <p role="status">{message}</p>}
          </form>
          {saved.revision > 0 && (
            <div className={styles.preview}>
              <h3>What students see now</h3>
              {saved.bannerEnabled ? <NoticeMarquee text={saved.noticeText} /> : <p>The scrolling banner is off.</p>}
              <ManualAccount
                accounts={[{ method: "BANK_TRANSFER", service: saved.bankName, holder: saved.accountTitle, account: saved.accountNumber, iban: saved.iban || null, qrUrl: saved.qrUrl }]}
                notice={saved.noticeText}
              />
              {saved.updatedAt && <small>Last saved {new Date(saved.updatedAt).toLocaleString("en-GB")} by {saved.updatedBy}</small>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
