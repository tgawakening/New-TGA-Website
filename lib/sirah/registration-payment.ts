import { z } from "zod";
import { sirahEvidenceSchema, sirahRegistrationSchema } from "./validation";

export const sirahManualSenderSchema = z
  .object({
    payerName: z.string().trim().min(2, "Enter the sender’s name.").max(120),
    senderAccount: z
      .string()
      .trim()
      .min(4, "Enter the sender’s account or wallet number.")
      .max(80),
    transactionReference: z
      .string()
      .trim()
      .min(2, "Enter the bank or wallet transaction reference.")
      .max(120),
    paymentDate: z.string().date("Choose the transfer date."),
    note: z.string().trim().max(1500).optional(),
  })
  .strict();

/** What a manual registration may send about the transfer. Nothing is
 * required: the form asks only for the receipt, and the amount, method and
 * terms come from the order. An older page may still send the sender fields;
 * when sent they are checked as before and kept on the evidence record. */
export const sirahManualSenderDetailsSchema = sirahManualSenderSchema.partial();

/** New public registrations always declare a server-eligible payment method. */
export const sirahPaymentRegistrationSchema = sirahRegistrationSchema
  .safeExtend({
    method: z.enum(["STRIPE", "PAYPAL", "BANK_TRANSFER", "JAZZCASH"], {
      error: "Choose an available payment method.",
    }),
    acceptedTermsVersion: z
      .string()
      .trim()
      .min(1, "Accept the payment and access terms."),
    earlyServiceRequested: z.boolean().optional(),
    digitalContentConsented: z.boolean().optional(),
    manualPayment: sirahManualSenderDetailsSchema.optional(),
    manualAmountConfirmed: z.boolean().optional(),
    residenceConfirmed: z.literal(true),
  })
  .superRefine((value, ctx) => {
    const manual = ["BANK_TRANSFER", "JAZZCASH"].includes(value.method);
    // Submitting confirms the amount (the order's own); only an explicit
    // "not confirmed" is refused.
    if (manual && value.manualAmountConfirmed === false)
      ctx.addIssue({
        code: "custom",
        path: ["manualAmountConfirmed"],
        message: "Confirm the manual payment amount.",
      });
    if (!manual && value.manualPayment)
      ctx.addIssue({
        code: "custom",
        path: ["manualPayment"],
        message: "Transfer evidence is only used for a manual payment.",
      });
  });

/** POST /api/sirah/orders/[id]/evidence: the receipt file is the only thing
 * a student has to send. Every detail is optional: revision and method
 * default to the order's own, the amount comes from the order's current due
 * (manualReceiptDueMinor), and the sender fields, when the registration form
 * sends them, are kept on the evidence record for the reviewer. */
export const sirahReceiptEvidenceSchema = sirahEvidenceSchema
  .extend({
    revision: sirahEvidenceSchema.shape.revision.optional(),
    method: sirahEvidenceSchema.shape.method.optional(),
    route: z.literal("UPLOAD").default("UPLOAD"),
  })
  .strict();
export const MAX_SIRAH_RECEIPT_BYTES = 4 * 1024 * 1024;
