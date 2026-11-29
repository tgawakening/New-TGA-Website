import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authorizeDirect, type MessagingActor } from "./access";

export class MessagingError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

/** Write the message, sequence and delivery outbox atomically. A client retry
 * with the same key returns the original only for the same conversation. */
export async function sendDirectMessage(actor: MessagingActor, input: { conversationId: string; clientMessageId: string; body: string; attachmentIds?: string[]; broadcastId?: string }) {
  const conversation = await authorizeDirect(actor, input.conversationId);
  if (!conversation) throw new MessagingError("Conversation not found.", 404);
  const body = input.body.trim();
  const attachmentIds = input.attachmentIds ?? [];
  if ((!body && !attachmentIds.length) || body.length > 20000 || !input.clientMessageId || input.clientMessageId.length > 191 || attachmentIds.length > 10 || new Set(attachmentIds).size !== attachmentIds.length) throw new MessagingError("Invalid message.", 400);
  const other = conversation.participants.find(participant => participant.principalId !== actor.principalId);
  if (!other) throw new MessagingError("Conversation not found.", 404);
  const existing = await prisma.message.findUnique({ where: { senderPrincipalId_clientMessageId: { senderPrincipalId: actor.principalId, clientMessageId: input.clientMessageId } }, include: { attachments: { select: { id: true } } } });
  if (existing) {
    if (existing.conversationId !== conversation.id || existing.body !== body || existing.broadcastId !== (input.broadcastId ?? null) || existing.attachments.length !== attachmentIds.length || existing.attachments.some(file => !attachmentIds.includes(file.id))) throw new MessagingError("Message key already used.", 409);
    return existing;
  }
  try {
    return await prisma.$transaction(async tx => {
      // The update locks the conversation row until commit, making sequences
      // ordered by commit even when multiple clients send simultaneously.
      const updated = await tx.conversation.update({ where: { id: conversation.id }, data: { lastSequence: { increment: 1 } }, select: { lastSequence: true } });
      const message = await tx.message.create({ data: { conversationId: conversation.id, senderPrincipalId: actor.principalId, sequence: updated.lastSequence, clientMessageId: input.clientMessageId, body, broadcastId: input.broadcastId } });
      if (attachmentIds.length) {
        const attached = await tx.messageAttachment.updateMany({ where: { id: { in: attachmentIds }, uploaderPrincipalId: actor.principalId, messageId: null, state: "READY", expiresAt: { gt: new Date() } }, data: { messageId: message.id, state: "ATTACHED", expiresAt: null } });
        if (attached.count !== attachmentIds.length) throw new MessagingError("Attachment is unavailable.", 400);
      }
      await tx.messageDelivery.create({ data: { messageId: message.id, recipientPrincipalId: other.principalId } });
      return message;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const duplicate = await prisma.message.findUnique({ where: { senderPrincipalId_clientMessageId: { senderPrincipalId: actor.principalId, clientMessageId: input.clientMessageId } }, include: { attachments: { select: { id: true } } } });
      if (duplicate && duplicate.conversationId === conversation.id && duplicate.body === body && duplicate.broadcastId === (input.broadcastId ?? null) && duplicate.attachments.length === attachmentIds.length && duplicate.attachments.every(file => attachmentIds.includes(file.id))) return duplicate;
      throw new MessagingError("Message key already used.", 409);
    }
    throw error;
  }
}

/** A read marker cannot exceed an existing message or move backwards. */
export async function markConversationRead(actor: MessagingActor, conversationId: string, sequence: bigint) {
  const conversation = await authorizeDirect(actor, conversationId);
  if (!conversation) throw new MessagingError("Conversation not found.", 404);
  if (sequence < BigInt(0) || sequence > conversation.lastSequence) throw new MessagingError("Invalid read position.", 400);
  if (sequence > BigInt(0) && !await prisma.message.findUnique({ where: { conversationId_sequence: { conversationId, sequence } }, select: { id: true } })) throw new MessagingError("Invalid read position.", 400);
  await prisma.conversationParticipant.updateMany({ where: { conversationId, principalId: actor.principalId, leftAt: null, lastReadSequence: { lt: sequence } }, data: { lastReadSequence: sequence, lastReadAt: new Date() } });
}
