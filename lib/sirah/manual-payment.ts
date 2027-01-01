/* The bank account, QR code and notice shown to students who pay manually.
 *
 * Staff enter and edit all of it in the admin (Course settings), stored in one
 * SirahManualPaymentSettings row. No real account detail belongs in the code.
 * Pure helpers only; the database side is
 * services/sirah-manual-payment.service.ts. */

/** The account as student pages receive it. Payments are received in this one
 * bank account only, whichever manual method an order carries. */
export type ManualPaymentAccount = {
  method: "BANK_TRANSFER";
  service: string;
  holder: string;
  account: string;
  iban: string | null;
  qrUrl: string | null;
};

export const DEFAULT_MANUAL_NOTICE =
  "Important: if you pay your fee manually, please pay into the bank account shown on your payment page. For security we receive fees in our bank account only, not through JazzCash or EasyPaisa. Then upload your receipt on your dashboard: it is approved within 24 hours, so there is no need to send it on WhatsApp. If you have already paid, or you pay by card, please ignore this message.";

/** Shown in place of the account until staff have saved one. */
export const MANUAL_DETAILS_MISSING =
  "Our bank details are not available here right now. Please contact payment support before sending any transfer.";

export const QR_MAX_BYTES = 1024 * 1024;

export class ManualPaymentInputError extends Error {}

export type ManualPaymentInput = {
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  /** "" when the account has none. */
  iban: string;
  noticeText: string;
  bannerEnabled: boolean;
};

/** ISO 13616 check (mod 97), which catches any single mistyped character. */
export function validIban(iban: string) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  // Pakistan: PK + 2 check digits + 4-letter bank code + 16 characters.
  if (iban.startsWith("PK") && !/^PK\d{2}[A-Z]{4}[A-Z0-9]{16}$/.test(iban)) return false;
  let remainder = 0;
  for (const character of iban.slice(4) + iban.slice(0, 4))
    for (const digit of parseInt(character, 36).toString()) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}

const line = (value: unknown, label: string, max: number) => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!text) throw new ManualPaymentInputError(`Enter the ${label}.`);
  if (text.length > max) throw new ManualPaymentInputError(`The ${label} is too long.`);
  return text;
};

export function parseManualPaymentInput(body: Record<string, unknown>): ManualPaymentInput {
  const accountNumber = line(body.accountNumber, "account number", 40);
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{3,}$/.test(accountNumber)) throw new ManualPaymentInputError("The account number can contain only letters, digits, spaces and dashes.");
  // Optional: not every account is published with one.
  const iban = String(body.iban ?? "").slice(0, 60).replace(/[\s-]/g, "").toUpperCase();
  if (iban && !validIban(iban)) throw new ManualPaymentInputError("This IBAN is not valid. Check it against the bank's own record.");
  return {
    bankName: line(body.bankName, "bank name", 120),
    accountTitle: line(body.accountTitle, "account title", 120),
    accountNumber,
    iban,
    noticeText: line(body.noticeText, "notice text", 1000),
    bannerEnabled: body.bannerEnabled === true,
  };
}
