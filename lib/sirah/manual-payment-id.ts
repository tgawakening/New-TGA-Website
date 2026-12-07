import { createHash } from "node:crypto";

/** The payment event id of a manual (bank / JazzCash / EasyPaisa) payment: one
 * transfer reference may credit one registration, once. Shared by receipt
 * approval and the admin monthly credit, so neither can reuse the other's. */
export function manualPaymentEventId(method: string, reference: string) {
  return `manual:${method}:${createHash("sha256").update(reference).digest("hex")}`;
}
