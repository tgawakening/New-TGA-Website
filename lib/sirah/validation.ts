import { z } from "zod";
import { countries } from "countries-list";
import { normalizeSirahPhone } from "./phone";
const country = z
  .string()
  .length(2)
  .toUpperCase()
  .refine((value) => value in countries, "Choose a valid country.");
export const sirahRegistrationSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: z
      .email()
      .max(254)
      .transform((v) => v.toLowerCase()),
    password: z.string().min(8).max(72).optional(),
    confirmPassword: z.string().optional(),
    phoneCountry: country,
    callingCode: z.string().regex(/^\+\d{1,4}$/),
    phone: z.string().trim().min(5).max(40),
    countryCode: country,
    plan: z.enum(["MONTHLY", "ANNUAL"]),
    requestKey: z.uuid(),
    couponCode: z.string().trim().max(64).optional(),
    method: z
      .enum(["STRIPE", "PAYPAL", "BANK_TRANSFER", "JAZZCASH"])
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.password && value.password !== value.confirmPassword)
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "Passwords must match.",
      });
    try {
      normalizeSirahPhone(value.phoneCountry, value.callingCode, value.phone);
    } catch (cause) {
      ctx.addIssue({
        code: "custom",
        path: ["phone"],
        message:
          cause instanceof Error ? cause.message : "Invalid phone number.",
      });
    }
  });
export const sirahRepriceSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    couponCode: z.string().trim().max(64).optional(),
    countryCode: country,
    plan: z.enum(["MONTHLY", "ANNUAL"]),
    method: z
      .enum(["STRIPE", "PAYPAL", "BANK_TRANSFER", "JAZZCASH"])
      .nullable(),
  })
  .strict();
export const sirahEvidenceSchema = z
  .object({
    revision: z.coerce.number().int().nonnegative(),
    // The order's own manual method; EasyPaisa only reaches here on an order
    // staff added (it is not offered on the public registration form).
    method: z.enum(["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]),
    route: z.enum(["UPLOAD", "WHATSAPP"]),
    payerName: z.string().trim().min(2).max(120).optional().or(z.literal("")),
    senderAccount: z.string().trim().min(4).max(80).optional(),
    transactionReference: z.string().trim().max(120).optional(),
    paymentDate: z.string().date().optional().or(z.literal("")),
    amount: z
      .string()
      .regex(/^\d+(\.\d{1,3})?$/)
      .optional()
      .or(z.literal("")),
    note: z.string().trim().max(1500).optional(),
    /** Early payment only: the due date (ISO) of the cycle the receipt pays,
     * as the account page showed it. Absent on every other submission. */
    cycleDueAt: z.iso.datetime().optional(),
  })
  .strict();
export const sirahAdminActionSchema = z
  .object({
    orderId: z.string().min(1),
    revision: z.number().int().nonnegative(),
    action: z.enum([
      "APPROVE",
      "REDUCE_FEE",
      "CLEAR_REDUCED_FEE",
      "PENDING",
      "REJECT",
      "CANCEL",
      "COMPLETE",
      "REFUND",
      "RETRY_NOTIFICATIONS",
      "RECONCILE_PROVIDER",
      "QUOTE_ANNUAL_REFUND",
      "COMPLETE_MANUALLY",
    ]),
    unusedEligibleMonths: z.number().int().min(0).max(12).optional(),
    note: z.string().trim().max(1500).optional(),
    verifiedAmount: z
      .string()
      .regex(/^\d+(\.\d{1,3})?$/)
      .optional(),
    currency: z.string().length(3).optional(),
    transactionReference: z.string().trim().max(150).optional(),
    paymentEventId: z.string().max(200).optional(),
    verifiedTransfer: z.boolean().optional(),
    // Staff review only: the account that received a manual payment.
    manualMethod: z.enum(["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"]).optional(),
    providerReference: z
      .string()
      .regex(/^[a-zA-Z0-9_-]+$/)
      .max(200)
      .optional(),
    refundReference: z.string().trim().max(150).optional(),
    /** COMPLETE_MANUALLY: the day the manual payment was received (YYYY-MM-DD). */
    receivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.action === "QUOTE_ANNUAL_REFUND" &&
      v.unusedEligibleMonths === undefined
    )
      ctx.addIssue({
        code: "custom",
        path: ["unusedEligibleMonths"],
        message: "Specify the staff-reviewed whole unused eligible months.",
      });
    if (v.action === "REDUCE_FEE" && !v.verifiedAmount)
      ctx.addIssue({ code: "custom", path: ["verifiedAmount"], message: "Enter the reduced fee." });
    if (["REFUND", "REDUCE_FEE", "CLEAR_REDUCED_FEE"].includes(v.action) && !v.note)
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "A reason is required.",
      });
    if (v.action === "CLEAR_REDUCED_FEE" && v.note && v.note.length > 500)
      ctx.addIssue({ code: "custom", path: ["note"], message: "Use at most 500 characters." });
    if (v.action === "COMPLETE_MANUALLY") {
      if (!v.manualMethod)
        ctx.addIssue({ code: "custom", path: ["manualMethod"], message: "Select the account that received the funds." });
      if (!v.transactionReference)
        ctx.addIssue({ code: "custom", path: ["transactionReference"], message: "Enter the transfer's transaction reference." });
      if (!v.receivedDate)
        ctx.addIssue({ code: "custom", path: ["receivedDate"], message: "Enter the date the payment was received." });
      if (!v.note)
        ctx.addIssue({ code: "custom", path: ["note"], message: "Record how staff verified the received funds." });
    }
    if (["APPROVE", "COMPLETE_MANUALLY"].includes(v.action) && v.verifiedTransfer !== true)
      ctx.addIssue({
        code: "custom",
        path: ["verifiedTransfer"],
        message: "Confirm that the funds were received.",
      });
  });
