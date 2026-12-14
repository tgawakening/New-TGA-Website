"use client";
import { useState, type ReactNode } from "react";
import { DirectUpload } from "./uploads/direct-upload";
import { useRegistrationStyles } from "./registration-styles";

/** The receipt for a manual payment on the registration page: a new
 * registration (upload scope chosen here, reported through onScope) and a
 * saved registration's first payment or correction (scope = order id).
 * Only the file is asked for: sender details, amount and notes are not. The
 * amount, method and terms come from the order on the server. */
export function ManualPaymentFields({
  errors = {},
  orderId,
  onScope,
  onFileChange,
}: {
  errors?: Record<string, string[]>;
  orderId?: string;
  onScope?: (scope: string) => void;
  onFileChange?: (file: File | null) => void;
}) {
  const styles = useRegistrationStyles();
  const [scope] = useState(() => orderId || crypto.randomUUID());
  return (
    <div className={styles.manualFields}>
      <ReceiptUploadField
        orderId={orderId}
        scope={scope}
        onScope={onScope}
        onFileChange={onFileChange}
        label="Payment receipt (JPG, PNG, WebP or PDF, max 4MB)"
        error={
          errors.receipt?.[0] ? (
            <small className={styles.fieldError} role="alert">
              {errors.receipt[0]}
            </small>
          ) : null
        }
      />
      <small>
        Your receipt is private. Enrolment follows TGA’s verification of
        received funds.
      </small>
    </div>
  );
}

/** The receipt file input (direct upload, sent as receiptToken). Used inside
 * ManualPaymentFields and, alone, by "Pay this month" on My account. */
export function ReceiptUploadField({
  orderId,
  scope,
  onScope,
  error,
  label = "Payment receipt (JPG, PNG, WebP or PDF)",
  onChosenChange,
  onFileChange,
}: {
  orderId?: string;
  /** Upload scope; defaults to the order id. */
  scope?: string;
  onScope?: (scope: string) => void;
  error?: ReactNode;
  label?: string;
  onChosenChange?: (chosen: boolean) => void;
  onFileChange?: (file: File | null) => void;
}) {
  const uploadScope = scope || orderId;
  return (
    <div>
      <span>{label}</span>
      {uploadScope && <DirectUpload purpose={orderId ? "evidence" : "registration"} scope={uploadScope} name="receiptToken" required={Boolean(orderId)} onScope={onScope} onChosenChange={onChosenChange} onFileChange={onFileChange} thumbnail />}
      <small>Keep the amount and transaction reference readable.</small>
      {error}
    </div>
  );
}
