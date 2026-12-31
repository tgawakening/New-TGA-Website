"use client";

import { useState } from "react";
import { conversionChoices } from "@/lib/sirah/conversion";
import { MANUAL_MONTHLY_METHODS, type ManualMonthlyMethod } from "@/lib/sirah/standard-monthly";
import styles from "./admin-students.module.css";

const METHOD_LABELS: Record<ManualMonthlyMethod, string> = {
  BANK_TRANSFER: "Bank transfer (Meezan)",
  JAZZCASH: "JazzCash",
  EASYPAISA: "EasyPaisa",
};
export type ConversionRequest =
  | { to: "SCHOLARSHIP"; reason: string }
  | { to: "PAYING"; reason: string; plan: string; method: string; fee: string };

const SCHOLARSHIP_COPY = {
  CONVERT: { button: "Convert to full scholarship", text: "Nothing more to pay, and access for the whole programme." },
  REOPEN: { button: "Reopen as full scholarship", text: "This registration was closed. It reopens as a free place, with access for the whole programme." },
  TIDY: { button: "Clear old payment details", text: "Already a full scholarship, with details of an earlier paying plan still on the record." },
};

/** Paying to full scholarship, or back. Shows only what the record allows. */
export function ConvertStudentForm({ order, busy, disabled, onConvert }: {
  order: Parameters<typeof conversionChoices>[0] & { currency: string; paidCount: number };
  busy: boolean;
  disabled: boolean;
  onConvert: (request: ConversionRequest) => void;
}) {
  const [plan, setPlan] = useState("MONTHLY");
  const { scholarship, paying } = conversionChoices(order);
  if (!scholarship && !paying) return null;
  const reason = (
    <label>
      Reason
      <input name="reason" required minLength={3} maxLength={500} />
    </label>
  );
  return (
    <section className="ga-admin-modal-section">
      <h4>Scholarship or paying</h4>
      {scholarship && (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            onConvert({ to: "SCHOLARSHIP", reason: String(new FormData(event.currentTarget).get("reason") || "").trim() });
          }}
        >
          <fieldset disabled={disabled}>
            <legend className="sr-only">{SCHOLARSHIP_COPY[scholarship].button}</legend>
            <p className={styles.groupMeta}>
              {SCHOLARSHIP_COPY[scholarship].text}
              {order.hasSubscription && " Their card subscription is cancelled now."}
              {" "}Payments already made stay on record and are not refunded.
            </p>
            {reason}
            <button type="submit" className="ga-admin-primary-btn">
              {busy ? "Saving…" : SCHOLARSHIP_COPY[scholarship].button}
            </button>
          </fieldset>
        </form>
      )}
      {paying && (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget), text = (name: string) => String(values.get(name) || "").trim();
            onConvert({ to: "PAYING", reason: text("reason"), plan: order.paidCount ? "MONTHLY" : plan, method: text("method"), fee: text("fee") });
          }}
        >
          <fieldset disabled={disabled}>
            <legend className="sr-only">Move to paying</legend>
            <p className={styles.groupMeta}>
              Ends the free place. This month&apos;s fee is owed now, and the course can close until it is paid.
              To keep it open meanwhile, use &quot;Allow LMS access without payment&quot; afterwards.
            </p>
            {!order.paidCount && (
              <label>
                Pays
                <select name="plan" value={plan} onChange={(event) => setPlan(event.target.value)}>
                  <option value="MONTHLY">Every month</option>
                  <option value="ANNUAL">Once, for the whole course</option>
                </select>
              </label>
            )}
            <label>
              {plan === "MONTHLY" || order.paidCount ? "Monthly fee" : "Course fee"} ({order.currency})
              <input name="fee" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={12} />
            </label>
            <label>
              Method
              <select name="method" required defaultValue="">
                <option value="" disabled>Choose a method</option>
                {MANUAL_MONTHLY_METHODS.map((method) => <option key={method} value={method}>{METHOD_LABELS[method]}</option>)}
              </select>
            </label>
            {reason}
            <button type="submit" className="ga-admin-primary-btn">{busy ? "Saving…" : "Move to paying"}</button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
