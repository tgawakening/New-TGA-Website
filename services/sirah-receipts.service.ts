import "server-only";
import {
  sirahAccessConsentsComplete,
  type SirahAccessConsents,
} from "@/lib/sirah/access-consent";
import type { SirahTerms } from "@/lib/sirah/config";
import { createHash } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import { inspectPdf, type PdfOpenAccess } from "@/lib/sirah/pdf-encryption";
import { prisma } from "@/lib/prisma";

import { sirahEvidenceSchema } from "@/lib/sirah/validation";
import { earlyPayEligible, manualReceiptDueMinor } from "@/lib/sirah/current-cycle";
import { paysPlanByReceipt } from "@/lib/sirah/plan-activation";
import { planMonthToPay } from "./sirah-plan-receipt.service";
import { readFlatAgreedFacts } from "./sirah-bespoke-signals.service";
import { z } from "zod";
import {
  ownedSirahOrder,
  auditSirah,
  SirahError,
} from "./sirah-registration.service";
import { serializable } from "./sirah-confirmation.service";
import {
  queueSirahNotice,
  dispatchSirahNotifications,
} from "./sirah-notifications.service";
import { MAX_SIRAH_RECEIPT_BYTES } from "@/lib/sirah/registration-payment";
import { readDirectUpload, verifyDirectUpload } from "@/lib/sirah/direct-upload";
import { ADMIN_EVIDENCE_TYPES, ADMIN_RECEIPT_UPLOADED, UPLOAD_MAX_BYTES } from "@/lib/sirah/direct-upload-policy";
export { MAX_SIRAH_RECEIPT_BYTES };
export async function validateSirahReceipt(data: Uint8Array, filename: string, maxBytes = MAX_SIRAH_RECEIPT_BYTES) {
  if (!data.byteLength || data.byteLength > maxBytes)
    throw new SirahError("Upload a JPG, PNG, WebP or PDF up to 4 MB.");
  const type = await fileTypeFromBuffer(data);
  if (
    !type ||
    !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(type.mime)
  )
    throw new SirahError("The file contents must be a JPG, PNG, WebP or PDF.");
  let pdfAccess: PdfOpenAccess = "NONE";
  try {
    if (type.mime === "application/pdf") {
      // Bank e-receipts are often encrypted only to restrict printing/copying;
      // they still open without a password. Load the structure regardless,
      // then decide from the security handler whether it opens freely.
      const pdf = await inspectPdf(data);
      pdfAccess = pdf.access;
      if (pdf.pages !== null && (!pdf.pages || pdf.pages > 100)) throw Error();
    } else {
      await sharp(data, { limitInputPixels: 20000000 }).raw().toBuffer();
    }
  } catch {
    throw new SirahError(
      "The receipt is damaged or has unsupported content. Upload a screenshot (JPG or PNG) instead.",
    );
  }
  if (pdfAccess === "PASSWORD_REQUIRED")
    throw new SirahError(
      "This PDF needs a password to open. Upload a screenshot of the receipt (JPG or PNG), or a copy saved without a password.",
    );
  if (pdfAccess === "UNSUPPORTED")
    throw new SirahError(
      "This PDF uses protection we can't open. Upload a screenshot of the receipt (JPG or PNG) instead.",
    );
  return {
    data: Buffer.from(data),
    filename:
      filename.replace(/[^a-zA-Z0-9_. -]/g, "_").slice(0, 100) ||
      `receipt.${type.ext}`,
    mime: type.mime,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}
/** A receipt staff received outside the site (WhatsApp, email): PNG, JPG or PDF up to 5 MB. */
export async function validateAdminSirahReceipt(data: Uint8Array, filename: string) {
  const maxBytes = UPLOAD_MAX_BYTES["admin-evidence"];
  if (!data.byteLength || data.byteLength > maxBytes)
    throw new SirahError(`Upload a PNG, JPG or PDF up to ${maxBytes / 1024 / 1024} MB.`);
  const receipt = await validateSirahReceipt(data, filename, maxBytes);
  if (!ADMIN_EVIDENCE_TYPES.includes(receipt.mime))
    throw new SirahError("The file contents must be a PNG, JPG or PDF.");
  return receipt;
}

/**
 * Staff attach a receipt the student sent outside the site. Stored exactly as
 * a student receipt (same table, same private storage, same protected link);
 * evidence only: payment and enrolment state are not changed. The order's
 * revision moves to the receipt's revision so receipt versions stay unique
 * and any open stale form reloads before acting.
 */
export async function attachAdminSirahReceipt(
  orderId: string,
  token: string,
  actor: string,
  note?: string,
) {
  const uploaded = await verifyDirectUpload(token, "admin-evidence", orderId, actor);
  const validated = await validateAdminSirahReceipt(
    await readDirectUpload(uploaded.key),
    uploaded.filename,
  );
  return serializable(async (tx) => {
    const order = await tx.sirahOrder.findUnique({
      where: { id: orderId },
      select: {
        revision: true,
        archivedAt: true,
        receipts: { select: { revision: true }, orderBy: { revision: "desc" }, take: 1 },
      },
    });
    if (!order) throw new SirahError("Registration not found.", 404);
    if (order.archivedAt) throw new SirahError("Restore this registration before attaching a receipt.", 409);
    if (await tx.sirahReceipt.findUnique({ where: { storageKey: uploaded.key }, select: { id: true } }))
      throw new SirahError("This receipt is already attached.", 409);
    const revision = Math.max(order.revision, order.receipts[0]?.revision ?? 0) + 1;
    const updated = await tx.sirahOrder.updateMany({
      where: { id: orderId, revision: order.revision },
      data: { revision },
    });
    if (updated.count !== 1)
      throw new SirahError("This registration has just changed. Reload and try again.", 409);
    const receipt = await tx.sirahReceipt.create({
      data: {
        orderId,
        revision,
        filename: validated.filename,
        mime: validated.mime,
        sha256: validated.sha256,
        storageKey: uploaded.key,
        data: new Uint8Array(0),
      },
      select: { id: true },
    });
    await auditSirah(tx, orderId, actor, ADMIN_RECEIPT_UPLOADED, {
      receiptId: receipt.id,
      revision,
      filename: validated.filename,
      mime: validated.mime,
      sizeBytes: validated.data.byteLength,
      receiptHash: validated.sha256,
      note: note?.trim() || null,
    });
    return { id: receipt.id, revision };
  });
}

type SirahEvidenceInput = z.infer<typeof sirahEvidenceSchema>;
/** What the evidence endpoint takes: every detail optional except where the
 * caller has one (sirahReceiptEvidenceSchema). */
export type SirahEvidenceSubmission = Omit<SirahEvidenceInput, "revision" | "method" | "route"> &
  Partial<Pick<SirahEvidenceInput, "revision" | "method" | "route">>;

const MANUAL_EVIDENCE_METHODS: readonly string[] = ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA"];

/** The service-start and recording-access choices this order already has on
 * record for these terms: the newest evidence submission or terms acceptance
 * that names the same version. Null when there is none. */
async function recordedAccessConsents(orderId: string, termsVersion: string) {
  const rows = await prisma.sirahAudit.findMany({
    where: { orderId, action: { in: ["EVIDENCE_SUBMITTED", "TERMS_ACCEPTED"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, action: true, detail: true },
    take: 50,
  });
  for (const row of rows) {
    const detail = row.detail as {
      termsVersion?: unknown;
      version?: unknown;
      earlyServiceRequested?: unknown;
      digitalContentConsented?: unknown;
    } | null;
    const version = row.action === "TERMS_ACCEPTED" ? detail?.version : detail?.termsVersion;
    if (version !== termsVersion) continue;
    return {
      auditId: row.id,
      consents: {
        earlyServiceRequested: detail?.earlyServiceRequested === true,
        digitalContentConsented: detail?.digitalContentConsented === true,
      } satisfies SirahAccessConsents,
    };
  }
  return null;
}

/**
 * A student's receipt for a manual order: AWAITING_REVIEW until staff verify
 * it; no money is recorded here. Only the receipt is required from the
 * student. The rest comes from the order when the request leaves it out:
 *   - terms version: the order's locked terms (still required to exist);
 *   - method / revision: the order's own (a sent value must still match);
 *   - amount: the order's current due (manualReceiptDueMinor), never a typed one;
 *   - consents: the choices already on record for these terms. A first
 *     payment (no month paid yet) still needs them complete, sent or on
 *     record; a later month's receipt reuses what the first payment recorded.
 * On a staff payment plan (paysPlanByReceipt) the receipt is for the plan month
 * owed, or the next one early, with that month's amount; staff already let the
 * student in, so locked terms and consents are not required.
 */
export async function submitSirahEvidence(
  orderId: string,
  userId: string,
  input: SirahEvidenceSubmission,
  file: { data: Uint8Array; name: string } | import("./sirah-manual-submission.service").SirahValidatedReceipt | null,
  acceptedTermsVersion?: string,
  sentConsents?: SirahAccessConsents,
) {
  const order = await ownedSirahOrder(orderId, userId);
  if (
    !order.method ||
    !MANUAL_EVIDENCE_METHODS.includes(order.method) ||
    (input.method !== undefined && order.method !== input.method)
  )
    throw new SirahError(
      "The evidence method does not match your locked order.",
    );
  const route = input.route ?? "UPLOAD";
  const revision = input.revision ?? order.revision;
  const terms = order.terms as SirahTerms | null;
  const onPlan = paysPlanByReceipt(order, !!(await prisma.sirahPaymentPlan.findUnique({ where: { orderId }, select: { id: true } })));
  if (onPlan ? terms?.version && acceptedTermsVersion && terms.version !== acceptedTermsVersion : !terms?.version || (acceptedTermsVersion && terms.version !== acceptedTermsVersion))
    throw new SirahError(
      "Review and accept your locked payment terms before submitting evidence.",
    );
  if (
    !onPlan && terms?.requiresConfirmedCommencement &&
    (!terms.cohortCommencementDate ||
      !Number.isFinite(Date.parse(terms.cohortCommencementDate)))
  )
    throw new SirahError(
      "A confirmed course commencement date is required before a new payment submission. Contact support if you already transferred.",
    );
  const recorded = sentConsents || !terms?.version
    ? null
    : await recordedAccessConsents(orderId, terms.version);
  const accessConsents: SirahAccessConsents =
    sentConsents ?? recorded?.consents ?? {};
  // Choices the student makes now are always checked. Left out, the first
  // payment still needs them on record; a later month does not ask again.
  if (
    !onPlan && terms &&
    (sentConsents || order.paidCount < 1) &&
    !sirahAccessConsentsComplete(terms, accessConsents)
  )
    throw new SirahError(
      "Please make the separate service-start and recording-access choices before submitting payment evidence.",
    );
  if (route === "UPLOAD" && !file)
    throw new SirahError(
      "Choose a receipt file, or select the WhatsApp submission route.",
    );
  const receipt = file
    ? ("name" in file ? await validateSirahReceipt(file.data, file.name) : file)
    : null;
  // The order's current due, not a figure typed into the form. Approval
  // records its own verified amount (sirah-admin.service), unchanged.
  let claimedAmount = manualReceiptDueMinor(order);
  // Early payment: the receipt for the next cycle while the order still reads
  // PAID (lib/sirah/current-cycle.ts earlyPayEligible). Only with a receipt.
  const early = input.cycleDueAt !== undefined;
  if (early && !receipt)
    throw new SirahError("Please attach your payment receipt to continue.");
  let earlyMonth = null as string | null;
  let planMonth = null as Awaited<ReturnType<typeof planMonthToPay>>;
  await serializable(async (tx) => {
    if (onPlan) {
      planMonth = await planMonthToPay(tx, order, new Date());
      if (!planMonth || (input.cycleDueAt !== undefined && planMonth.dueAt.getTime() !== Date.parse(input.cycleDueAt)))
        throw new SirahError("This month's payment has changed. Reload the page to see what is due now.", 409);
      const updated = await tx.sirahOrder.updateMany({
        where: {
          id: orderId,
          userId,
          revision,
          paymentState: { in: ["PAID", "UNPAID", "REJECTED", "FAILED"] },
          enrolmentState: order.enrolmentState,
          cancelledAt: null,
        },
        data: { paymentState: "AWAITING_REVIEW", revision: { increment: 1 } },
      });
      if (updated.count !== 1)
        throw new SirahError(
          "This submission has changed or is already being reviewed. Reload before resubmitting.",
          409,
        );
      claimedAmount = planMonth.dueMinor;
      earlyMonth = planMonth.label;
    } else if (early) {
      const current = await tx.sirahOrder.findFirst({
        where: { id: orderId, userId },
        include: { paymentPlan: { select: { id: true } } },
      });
      if (!current || current.revision !== revision || current.paymentState !== "PAID")
        throw new SirahError(
          "This submission has changed or is already being reviewed. Reload before resubmitting.",
          409,
        );
      if (current.nextBillingAt?.getTime() !== Date.parse(input.cycleDueAt!))
        throw new SirahError(
          "This month's payment has changed. Reload the page to see what is due now.",
          409,
        );
      const facts = await readFlatAgreedFacts(tx, current);
      const eligible = earlyPayEligible(
        {
          plan: current.plan,
          method: current.method,
          paymentState: current.paymentState,
          enrolmentState: current.enrolmentState,
          paidCount: current.paidCount,
          cancelled: !!current.cancelledAt,
          hasBillingProfile: !!current.providerSubscriptionId,
          hasPaymentPlan: !!current.paymentPlan,
          amountMinor: current.amountMinor,
          refundedMinor: current.refundedMinor,
          archived: !!current.archivedAt,
          ...facts,
          nextBillingAt: current.nextBillingAt,
          programmeEnd: current.programmeEnd,
          cycle: current,
        },
        new Date(),
      );
      if (!eligible)
        throw new SirahError(
          "This month can't be paid early here. Reload the page, or contact payment support.",
        );
      if (
        await tx.sirahReceipt.findFirst({
          where: { orderId, sha256: receipt!.sha256 },
          select: { id: true },
        })
      )
        throw new SirahError(
          "This receipt was already submitted for an earlier month. Upload the receipt for this payment.",
          409,
        );
      const updated = await tx.sirahOrder.updateMany({
        where: {
          id: orderId,
          userId,
          revision,
          paymentState: "PAID",
          nextBillingAt: current.nextBillingAt,
        },
        data: { paymentState: "AWAITING_REVIEW", revision: { increment: 1 } },
      });
      if (updated.count !== 1)
        throw new SirahError(
          "This submission has changed or is already being reviewed. Reload before resubmitting.",
          409,
        );
      earlyMonth = eligible.upcomingMonth;
    } else {
      const updated = await tx.sirahOrder.updateMany({
        where: {
          id: orderId,
          userId,
          revision,
          paymentState: { in: ["UNPAID", "REJECTED", "FAILED"] },
          enrolmentState: { in: ["PENDING", "ACTIVE"] },
        },
        data: { paymentState: "AWAITING_REVIEW", revision: { increment: 1 } },
      });
      if (updated.count !== 1)
        throw new SirahError(
          "This submission has changed or is already being reviewed. Reload before resubmitting.",
          409,
        );
    }
    if (receipt)
      await tx.sirahReceipt.create({
        data: { orderId, revision: revision + 1, ...receipt },
      });
    await auditSirah(tx, orderId, `student:${userId}`, "EVIDENCE_SUBMITTED", {
      termsVersion: terms?.version ?? null,
      cohortCommencementDate: terms?.cohortCommencementDate || null,
      cohortRevision: terms?.cohortRevision ?? null,
      earlyServiceRequested: accessConsents.earlyServiceRequested === true,
      digitalContentConsented: accessConsents.digitalContentConsented === true,
      earlyServiceRequestText: terms?.earlyServiceRequestText || null,
      digitalContentConsentText: terms?.digitalContentConsentText || null,
      // Carried from this order's earlier record when the request sent none.
      ...(recorded ? { accessConsentsFrom: recorded.auditId } : {}),
      route,
      payerName: input.payerName || null,
      senderAccount:
        "senderAccount" in input ? input.senderAccount || null : null,
      transactionReference: input.transactionReference || null,
      paymentDate: input.paymentDate || null,
      claimedAmountMinor: claimedAmount,
      currency: order.currency,
      note: input.note || null,
      receiptHash: receipt?.sha256 || null,
      // Same action, so admin approval reads it as usual; marks a payment
      // sent before the sweep made its cycle due.
      ...(planMonth ? { periodMonth: planMonth.periodMonth } : {}),
      ...(early ? { early: true, cycleDueAt: input.cycleDueAt } : {}),
    });
    await queueSirahNotice(
      tx,
      orderId,
      "SUBMITTED",
      String(revision + 1),
    );
  });
  await dispatchSirahNotifications(orderId).catch(() => {});
  if (earlyMonth)
    return {
      message: `Your payment for ${earlyMonth} has been received. The TGA team verifies it before it counts as paid.`,
    };
  return {
    message:
      "Your payment submission has been received. Enrolment confirmation follows admin approval.",
  };
}
export async function readSirahReceipt(
  id: string,
  userId: string | null,
  admin: boolean,
) {
  const receipt = await prisma.sirahReceipt.findUnique({
    where: { id },
    include: { order: { select: { userId: true } } },
  });
  if (!receipt || (!admin && receipt.order.userId !== userId))
    throw new SirahError("Receipt not found.", 404);
  return receipt;
}
