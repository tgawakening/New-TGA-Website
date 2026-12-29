import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { SirahError } from "./sirah-registration.service";

export const sirahLeftReasonSchema = z
  .object({
    orderId: z.string().min(1).max(64),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

/**
 * Record (or edit) why a cancelled student left. It writes only the three
 * leftReason* fields: never payment, enrolment, access or billing, and it does
 * not bump `revision`, so a concurrent payment action is never forced to
 * reload. No email is sent.
 */
export async function setSirahLeftReason(
  input: z.infer<typeof sirahLeftReasonSchema>,
  actor: string,
  now = new Date(),
) {
  const order = await prisma.sirahOrder.findFirst({
    where: { id: input.orderId, course: { slug: SIRAH_SLUG }, archivedAt: null },
    select: { id: true, enrolmentState: true, leftReason: true, leftReasonBy: true, leftReasonAt: true },
  });
  if (!order) throw new SirahError("Registration not found.", 404);
  const refusal = "A reason for leaving can only be saved for a cancelled enrolment.";
  if (order.enrolmentState !== "CANCELLED") throw new SirahError(refusal, 409);
  if (order.leftReason === input.reason)
    return { changed: false, previous: order.leftReason, leftReason: order.leftReason, leftReasonBy: order.leftReasonBy, leftReasonAt: order.leftReasonAt };
  const data = { leftReason: input.reason, leftReasonBy: actor, leftReasonAt: now };
  // Conditional on the state, in case the enrolment changed since the read.
  const saved = await prisma.sirahOrder.updateMany({
    where: { id: order.id, enrolmentState: "CANCELLED", archivedAt: null },
    data,
  });
  if (!saved.count) throw new SirahError(refusal, 409);
  return { changed: true, previous: order.leftReason, ...data };
}
