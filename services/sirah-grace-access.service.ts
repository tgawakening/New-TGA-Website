import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { SIRAH_GRACE_ENROLMENT_STATES } from "@/lib/sirah/fee-status";
import { auditSirah, SirahError } from "./sirah-registration.service";

export const GRACE_ACCESS_GRANTED = "GRACE_ACCESS_GRANTED";
export const GRACE_ACCESS_REVOKED = "GRACE_ACCESS_REVOKED";
/** Longest single grant: grace is meant to be re-granted month by month. */
const MAX_GRACE_DAYS = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

const orderId = z.string().min(1).max(64);
export const sirahGraceAccessSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("GRANT"),
    orderId,
    /** A Pakistan calendar day, YYYY-MM-DD: access runs to the end of it. */
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reason: z.string().trim().min(3).max(500),
  }).strict(),
  z.object({ action: z.literal("CLEAR"), orderId }).strict(),
]);
export type SirahGraceAccessInput = z.infer<typeof sirahGraceAccessSchema>;

/** Last instant (23:59:59.999 Asia/Karachi, UTC+5, no DST) of a YYYY-MM-DD day, or null if no such day. */
export function graceAccessEndOfDay(day: string) {
  const end = new Date(`${day}T23:59:59.999+05:00`);
  if (Number.isNaN(end.getTime())) return null;
  // Rejects 2026-02-30 and the like, which Date would roll over.
  return new Date(end.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10) === day ? end : null;
}

/**
 * Staff "pay later" access: grant (or replace) or clear a dated grace on one
 * order, with an audit row. It writes only the four graceAccess* fields: never
 * paidCount, paymentState, nextBillingAt, accessEndsAt or revenue, and it does
 * not bump `revision` (like the group marker), so a concurrent payment action
 * is never forced to reload. canAccessSirah reads the grace.
 */
export async function setSirahGraceAccess(input: SirahGraceAccessInput, actor: string, now = new Date()) {
  const order = await prisma.sirahOrder.findFirst({
    where: { id: input.orderId, course: { slug: SIRAH_SLUG }, archivedAt: null },
    select: { id: true, enrolmentState: true, cancelledAt: true, excludedAt: true, programmeEnd: true, graceAccessUntil: true, graceAccessReason: true, graceAccessGrantedBy: true },
  });
  if (!order) throw new SirahError("Registration not found.", 404);
  const previous = order.graceAccessUntil
    ? { until: order.graceAccessUntil.toISOString(), reason: order.graceAccessReason, by: order.graceAccessGrantedBy }
    : null;

  if (input.action === "CLEAR") {
    if (!order.graceAccessUntil) return { changed: false, graceAccessUntil: null };
    return prisma.$transaction(async (tx) => {
      await tx.sirahOrder.update({
        where: { id: order.id },
        data: { graceAccessUntil: null, graceAccessReason: null, graceAccessGrantedBy: null, graceAccessGrantedAt: null },
      });
      await auditSirah(tx, order.id, actor, GRACE_ACCESS_REVOKED, { previous, by: actor });
      return { changed: true, graceAccessUntil: null };
    });
  }

  // ACTIVE, COMPLETED and PENDING may be granted: a student who owes is moved
  // to PENDING when their access lapses, and grace is for exactly them. Only a
  // cancelled or excluded registration is refused (archived ones are not found).
  if (order.cancelledAt || !SIRAH_GRACE_ENROLMENT_STATES.includes(order.enrolmentState))
    throw new SirahError("This registration is cancelled. Grace access cannot be granted.", 409);
  if (order.excludedAt)
    throw new SirahError("This registration is excluded. Grace access cannot be granted.", 409);
  const until = graceAccessEndOfDay(input.until);
  if (!until) throw new SirahError("Choose a valid date.");
  if (until <= now) throw new SirahError("Choose today or a later date.");
  if (until.getTime() - now.getTime() > MAX_GRACE_DAYS * DAY_MS)
    throw new SirahError(`Choose a date within ${MAX_GRACE_DAYS} days. Grace can be granted again later.`);
  if (order.programmeEnd && order.programmeEnd <= now)
    throw new SirahError("The programme has ended for this registration.", 409);
  return prisma.$transaction(async (tx) => {
    await tx.sirahOrder.update({
      where: { id: order.id },
      data: { graceAccessUntil: until, graceAccessReason: input.reason, graceAccessGrantedBy: actor, graceAccessGrantedAt: now },
    });
    await auditSirah(tx, order.id, actor, GRACE_ACCESS_GRANTED, { until: until.toISOString(), reason: input.reason, by: actor, previous });
    return { changed: true, graceAccessUntil: until };
  });
}
