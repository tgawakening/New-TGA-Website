"use client";
import { useState } from "react";
import { MANUAL_DETAILS_MISSING, type ManualPaymentAccount } from "@/lib/sirah/manual-payment";
import { PAYMENT_SUPPORT_URL } from "@/lib/sirah/support";
import s from "./manual-account.module.css";

/** Where to pay a manual fee: the bank account and QR code staff saved in the
 * admin, with the notice beside them. Used by every manual payment page. */
export function ManualAccount({ accounts, notice }: { accounts: ManualPaymentAccount[]; notice?: string | null }) {
  const [copied, setCopied] = useState<string | null>(null);
  if (!accounts.length)
    return (
      <p className={s.notice} role="status">
        {MANUAL_DETAILS_MISSING}{" "}
        <a href={PAYMENT_SUPPORT_URL} target="_blank" rel="noopener noreferrer">Contact payment support</a>
      </p>
    );
  return (
    <div className={s.wrap}>
      {notice ? <p className={s.notice} role="note">{notice}</p> : null}
      {accounts.map((account) => (
        <div key={account.account} className={s.account}>
          <dl className={s.details}>
            {(
              [
                ["Bank", account.service],
                ["Account title", account.holder],
                ["Account number", account.account],
                ...(account.iban ? [["IBAN", account.iban]] : []),
              ] as Array<[string, string]>
            ).map(([label, value]) => (
              <div key={label} className={s.row}>
                <dt>{label}</dt>
                <dd>
                  <span>{value}</span>
                  {label === "Bank" ? null : (
                    <button
                      type="button"
                      className={s.copy}
                      aria-label={`Copy ${label.toLowerCase()}`}
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(value)
                          .then(() => setCopied(label))
                          .catch(() => setCopied(null))
                      }
                    >
                      {copied === label ? "Copied" : "Copy"}
                    </button>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {account.qrUrl ? (
            <figure className={s.qr}>
              {/* Served as saved by staff; next/image would resample the code. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={account.qrUrl} alt={`QR code for paying into the ${account.service} account`} width={200} height={200} />
              <figcaption>Scan in your banking app</figcaption>
            </figure>
          ) : null}
        </div>
      ))}
    </div>
  );
}
