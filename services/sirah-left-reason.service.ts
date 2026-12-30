import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { SIRAH_CLOSED, SIRAH_LEFT_CHOICES, sirahIsClosed } from "@/lib/sirah/left-students";
import { SirahError } from "./sirah-registration.service";

/** A type, a written reason, or both. An omitted field is left as it is;
 * an empty reason or a null type clears it. */
export const sirahLeftReasonSchema = z
  .object({
    orderId: z.string().min(1).max(64),
    reason: z
      .string()
      .trim()
      .max(500)
      .refine((value) => !value || value.length >= 3)
      .optional(),
    leftType: z.enum(SIRAH_LEFT_CHOICES).nullable().optional(),
  })
  .strict()
  .refine((input) => input.reason || input.leftType);

/**
 * Record (or edit) why a student whose place was cancelled left (paid time may
 * remain), or that they
 * are still continuing (lib/sirah/left-students.ts). It writes only leftType and the three leftReason* fields: never
 * payment, enrolment, access or billing, and it does not bump `revision`, so
 * a concurrent payment action is never forced to reload. No email is sent.
 */
export async function setSirahLeftReason(
  input: z.infer<typeof sirahLeftReasonSchema>,
  actor: string,
  now = new Date(),
) {
  const order = await prisma.sirahOrder.findFirst({
    where: { id: input.orderId, course: { slug: SIRAH_SLUG }, archivedAt: null },
    select: {
      id: true, enrolmentState: true, cancelledAt: true,
      leftType: true, leftReason: true, leftReasonBy: true, leftReasonAt: true,
    },
  });
  if (!order) throw new SirahError("Registration not found.", 404);
  const refusal = "A reason for leaving can only be saved for a student whose enrolment or subscription was cancelled.";
  if (!sirahIsClosed(order)) throw new SirahError(refusal, 409);
  const previous = { reason: order.leftReason, leftType: order.leftType };
  const leftReason = input.reason === undefined ? order.leftReason : input.reason || null;
  const leftType = input.leftType === undefined ? order.leftType : input.leftType;
  if (order.leftReason === leftReason && order.leftType === leftType)
    return { changed: false, previous, leftType, leftReason, leftReasonBy: order.leftReasonBy, leftReasonAt: order.leftReasonAt };
  const data = { leftType, leftReason, leftReasonBy: actor, leftReasonAt: now };
  // Conditional on being closed, in case the enrolment changed since the read.
  const saved = await prisma.sirahOrder.updateMany({
    where: { id: order.id, archivedAt: null, ...SIRAH_CLOSED },
    data,
  });
  if (!saved.count) throw new SirahError(refusal, 409);
  return { changed: true, previous, ...data };
}
