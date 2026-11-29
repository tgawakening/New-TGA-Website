import "server-only";
import { prisma } from "@/lib/prisma";
import { authorizeDirect, type MessagingActor } from "./access";
import { MessagingError } from "./messages";

export async function listConversations(actor: MessagingActor, cursor: string | null, limit: number) {
  const items = [];
  let after = cursor;
  let hasMore = true;
  // Bound each request even if many formerly authorized memberships remain.
  for (let scanned = 0; scanned < 500 && items.length < limit && hasMore;) {
    const batchSize = Math.min(50, 500 - scanned);
    const rows = await prisma.conversationParticipant.findMany({
      where: { principalId: actor.principalId, leftAt: null, ...(after ? { conversationId: { gt: after } } : {}) },
      orderBy: { conversationId: "asc" }, take: batchSize,
      select: { conversationId: true, lastReadSequence: true },
    });
    if (!rows.length) { hasMore = false; break; }
    for (const row of rows) {
      scanned++; after = row.conversationId;
      const conversation = await authorizeDirect(actor, row.conversationId);
      if (conversation) {
        const [last, unread] = await Promise.all([
          prisma.message.findFirst({ where: { conversationId: conversation.id }, orderBy: { sequence: "desc" }, select: { id: true, body: true, sequence: true, senderPrincipalId: true, createdAt: true, deletedAt: true } }),
          prisma.message.count({ where: { conversationId: conversation.id, sequence: { gt: row.lastReadSequence }, senderPrincipalId: { not: actor.principalId }, deletedAt: null } }),
        ]);
        items.push({ id: conversation.id, contextType: conversation.contextType, contextId: conversation.contextId, lastReadSequence: row.lastReadSequence.toString(), unread, lastMessage: last ? { ...last, body: last.deletedAt ? null : last.body, sequence: last.sequence.toString() } : null });
      }
      if (items.length === limit) break;
    }
    if (items.length < limit && rows.length < batchSize) hasMore = false;
  }
  return { items, nextCursor: hasMore ? after : null };
}

const messageSelect = { id: true, conversationId: true, senderPrincipalId: true, sequence: true, kind: true, body: true, createdAt: true, updatedAt: true, editedAt: true, deletedAt: true, attachments: { select: { id: true, filename: true, contentType: true, sizeBytes: true } } } as const;
function publicMessage(row: Awaited<ReturnType<typeof prisma.message.findMany<{ select: typeof messageSelect }>>>[number]) {
  return { ...row, sequence: row.sequence.toString(), body: row.deletedAt ? null : row.body, attachments: row.deletedAt ? [] : row.attachments.map(file => ({ ...file, sizeBytes: file.sizeBytes.toString() })) };
}
export async function getMessages(actor: MessagingActor, conversationId: string, options: { before?: bigint; after?: bigint; limit: number }) {
  if (!await authorizeDirect(actor, conversationId)) throw new MessagingError("Conversation not found.", 404);
  const rows = await prisma.message.findMany({ where: { conversationId, ...(options.after !== undefined ? { sequence: { gt: options.after } } : options.before !== undefined ? { sequence: { lt: options.before } } : {}) }, orderBy: { sequence: options.after !== undefined ? "asc" : "desc" }, take: options.limit + 1, select: messageSelect });
  const more = rows.length > options.limit;
  const page = rows.slice(0, options.limit);
  return { items: (options.after !== undefined ? page : page.reverse()).map(publicMessage), hasMore: more };
}

export async function editOrDeleteMessage(actor: MessagingActor, id: string, body: string | null) {
  const message = await prisma.message.findUnique({ where: { id }, select: { id: true, conversationId: true, senderPrincipalId: true, deletedAt: true } });
  if (!message || message.senderPrincipalId !== actor.principalId || !await authorizeDirect(actor, message.conversationId)) throw new MessagingError("Message not found.", 404);
  if (message.deletedAt) throw new MessagingError("Message has been deleted.", 409);
  if (body !== null && (!body.trim() || body.trim().length > 20000)) throw new MessagingError("Invalid message.", 400);
  const now = new Date();
  const changed = await prisma.message.updateMany({ where: { id, senderPrincipalId: actor.principalId, deletedAt: null }, data: body === null ? { body: "", deletedAt: now } : { body: body.trim(), editedAt: now } });
  if (!changed.count) throw new MessagingError("Message has been deleted.", 409);
  return { id, updatedAt: now, deletedAt: body === null ? now : null, editedAt: body === null ? null : now };
}
