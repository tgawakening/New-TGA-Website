import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authorizeDirect, messagingActor } from "./access";

/** Keep the admin bell's message count separate from its browser-local seen
 * marker. Conversation read positions remain the source of truth. */
export async function superAdminUnreadMessages() {
  try {
    const actor = await messagingActor();
    if (!actor || actor.role !== "SUPER_ADMIN") return 0;
    const memberships = await prisma.conversationParticipant.findMany({ where: { principalId: actor.principalId, leftAt: null }, select: { conversationId: true, lastReadSequence: true } });
    let unread = 0;
    for (const membership of memberships) {
      if (!await authorizeDirect(actor, membership.conversationId)) continue;
      unread += await prisma.message.count({ where: { conversationId: membership.conversationId, sequence: { gt: membership.lastReadSequence }, senderPrincipalId: { not: actor.principalId }, deletedAt: null } });
    }
    return unread;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022")) return 0;
    throw error;
  }
}
