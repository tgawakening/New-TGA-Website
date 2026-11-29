import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authorizeDirect, type MessagingActor } from "./access";

const LEASE_MS = 2 * 60_000;
const MAX_ATTEMPTS = 5;
/** A claimed delivery either atomically links its existing bell notification or
 * is retried. The notification's own queue handles email delivery. */
export async function dispatchMessageDeliveries(now = new Date(), limit = 100) {
  const free = [{ lockedUntil: null }, { lockedUntil: { lt: now } }];
  try {
    await prisma.messageDelivery.updateMany({ where: { state: "SENDING", attempts: { gte: MAX_ATTEMPTS }, lockedUntil: { lt: now } }, data: { state: "GAVE_UP", lockedUntil: null, lastError: "Delivery lease expired after the final attempt." } });
    const rows = await prisma.messageDelivery.findMany({ where: { state: { in: ["PENDING", "RETRY", "SENDING"] }, attempts: { lt: MAX_ATTEMPTS }, OR: free }, orderBy: { createdAt: "asc" }, take: limit, include: { recipient: { include: { user: true } }, message: { select: { id: true, conversationId: true, deletedAt: true } } } });
    let delivered = 0;
    for (const row of rows) {
      const leaseUntil = new Date(now.getTime() + LEASE_MS);
      const claim = await prisma.messageDelivery.updateMany({ where: { id: row.id, state: row.state, attempts: row.attempts, OR: free }, data: { state: "SENDING", attempts: { increment: 1 }, lockedUntil: leaseUntil } });
      if (!claim.count) continue;
      const lease = { id: row.id, state: "SENDING", lockedUntil: leaseUntil } as const;
      try {
        const principal = row.recipient;
        const actor: MessagingActor = { principalId: principal.id, userId: principal.userId, email: principal.user?.email || "", role: principal.principalKey === "system:super-admin" && !principal.userId ? "SUPER_ADMIN" : "STUDENT" };
        const conversation = !row.message.deletedAt && await authorizeDirect(actor, row.message.conversationId);
        if (!conversation) { await prisma.messageDelivery.updateMany({ where: lease, data: { state: "CANCELLED", lockedUntil: null, completedAt: now, lastError: "Recipient no longer has access." } }); continue; }
        if (!principal.userId) {
          if (principal.principalKey !== "system:super-admin") { await prisma.messageDelivery.updateMany({ where: lease, data: { state: "CANCELLED", lockedUntil: null, completedAt: now } }); continue; }
          // The admin bell derives unread directly from durable read positions.
          await prisma.messageDelivery.updateMany({ where: lease, data: { state: "DONE", lockedUntil: null, completedAt: now } }); delivered++; continue;
        }
        const member = conversation.participants.find(item => item.principalId === principal.id);
        const link = member?.role === "STUDENT" ? "/seerah/classroom/messages" : principal.user?.role === "SIRAH_REVIEWER" ? "/admin/sirah/messages" : "/seerah/classroom/teaching/messages";
        const key = `MESSAGE:${row.messageId}:-:${principal.userId}`;
        await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM MessageDelivery WHERE id = ${row.id} FOR UPDATE`;
          const current = await tx.messageDelivery.findFirst({ where: lease, select: { id: true } });
          if (!current) return;
          const notification = await tx.lmsNotification.upsert({ where: { dedupeKey: key }, update: {}, create: { userId: principal.userId!, type: "MESSAGE", title: "New message", body: "You have a new message in the Sīrah classroom.", link, dedupeKey: key, emailState: "PENDING" } });
          await tx.messageDelivery.updateMany({ where: lease, data: { notificationId: notification.id, state: "DONE", lockedUntil: null, completedAt: now, lastError: null } });
        });
        delivered++;
      } catch (error) {
        await prisma.messageDelivery.updateMany({ where: lease, data: { state: row.attempts + 1 >= MAX_ATTEMPTS ? "GAVE_UP" : "RETRY", lockedUntil: new Date(now.getTime() + 5 * 60_000), lastError: "Delivery deferred after an error." } });
        console.error("[messaging] delivery failed", error);
      }
    }
    return { available: true, delivered };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022")) return { available: false, delivered: 0 };
    throw error;
  }
}
