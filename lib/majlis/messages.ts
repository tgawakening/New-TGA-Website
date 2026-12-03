import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { enqueueTargetPreview } from "@/lib/files/preview-pipeline";
import { authorizeConversation, MajlisError, restrictionsFor, type MajlisActor } from "./access";
import { touchParticipant } from "./conversations";
import { displayNames } from "./profiles";
import { mayEditMessage, mayModerate, mayPin, mayPost } from "./rules";
import { MESSAGE_MAX, REACTIONS, ReactionKey, type ConversationDetail, type MessageView, type PollResult, type ThreadView } from "./types";

/* Messages in a Majlis conversation (Part B). Every function starts at
 * authorizeConversation (lib/majlis/access) and returns only what that member
 * may see: messages from members they blocked, were blocked by, or muted are
 * left out; deleted and removed messages keep a placeholder, and their text
 * is shown only to moderators. Nothing here ever hard-deletes a message. */

const PAGE = 60;
const ROW_SELECT = {
  id: true,
  conversationId: true,
  senderPrincipalId: true,
  sequence: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  editedAt: true,
  deletedAt: true,
  parentMessageId: true,
  pinnedAt: true,
  removedAt: true,
  originalBody: true,
  attachments: { where: { state: "ATTACHED" }, select: { id: true, filename: true, contentType: true, sizeBytes: true } },
} satisfies Prisma.MessageSelect;
type Row = Prisma.MessageGetPayload<{ select: typeof ROW_SELECT }>;

type Context = { actor: MajlisActor; moderator: boolean; hiddenPrincipals: Set<string> };

async function context(actor: MajlisActor): Promise<Context> {
  const r = await restrictionsFor(actor.userId);
  const users = [...new Set([...r.hidden, ...r.muted])];
  const principals = users.length ? await prisma.messagingPrincipal.findMany({ where: { userId: { in: users } }, select: { id: true } }) : [];
  return { actor, moderator: mayModerate(actor), hiddenPrincipals: new Set(principals.map((p) => p.id)) };
}

/** Authors: display name and a Teacher / Team badge. The env Super Admin has no user row. */
async function authors(principalIds: string[]) {
  const principals = await prisma.messagingPrincipal.findMany({ where: { id: { in: [...new Set(principalIds)] } }, select: { id: true, userId: true } });
  const userIds = principals.flatMap((p) => (p.userId ? [p.userId] : []));
  const [names, users, hosts] = await Promise.all([
    displayNames(userIds),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, role: true } }),
    prisma.zoomHost.findMany({ where: { active: true }, select: { email: true } }),
  ]);
  const hostEmails = new Set(hosts.map((h) => h.email.trim().toLowerCase()));
  const userBy = new Map(users.map((u) => [u.id, u]));
  return new Map(
    principals.map((p) => {
      const user = p.userId ? userBy.get(p.userId) : null;
      const badge = !p.userId || user?.role === "SIRAH_REVIEWER" || user?.role === "SIRAH_VIEWER" ? "Team" : user && hostEmails.has(user.email.trim().toLowerCase()) ? "Teacher" : null;
      return [p.id, { principalId: p.id, userId: p.userId, name: p.userId ? (names.get(p.userId) ?? "A member") : "The Global Awakening team", badge }];
    }),
  );
}

async function views(ctx: Context, rows: Row[]): Promise<MessageView[]> {
  const shown = rows.filter((r) => ctx.moderator || !ctx.hiddenPrincipals.has(r.senderPrincipalId));
  if (!shown.length) return [];
  const ids = shown.map((r) => r.id);
  const [who, reactions, replies, reports] = await Promise.all([
    authors(shown.map((r) => r.senderPrincipalId)),
    prisma.messageReaction.findMany({ where: { messageId: { in: ids } }, select: { messageId: true, principalId: true, emoji: true } }),
    prisma.message.groupBy({ by: ["parentMessageId"], where: { parentMessageId: { in: ids }, deletedAt: null, removedAt: null }, _count: { _all: true }, _max: { createdAt: true } }),
    prisma.contentReport.findMany({ where: { messageId: { in: ids }, reporterPrincipalId: ctx.actor.principalId }, select: { messageId: true } }),
  ]);
  const replyBy = new Map(replies.map((r) => [r.parentMessageId, r]));
  const reported = new Set(reports.map((r) => r.messageId));
  return shown.map((r) => {
    const state = r.removedAt ? "removed" : r.deletedAt ? "deleted" : "ok";
    const mine = r.senderPrincipalId === ctx.actor.principalId;
    const counts = new Map<ReactionKey, { count: number; mine: boolean }>();
    for (const x of reactions) {
      if (x.messageId !== r.id) continue;
      const key = ReactionKey.safeParse(x.emoji);
      if (!key.success) continue;
      if (!ctx.moderator && ctx.hiddenPrincipals.has(x.principalId)) continue;
      const c = counts.get(key.data) ?? { count: 0, mine: false };
      counts.set(key.data, { count: c.count + 1, mine: c.mine || x.principalId === ctx.actor.principalId });
    }
    const reply = replyBy.get(r.id);
    return {
      id: r.id,
      sequence: Number(r.sequence),
      parentId: r.parentMessageId,
      author: who.get(r.senderPrincipalId) ?? { principalId: r.senderPrincipalId, userId: null, name: "A member", badge: null },
      mine,
      body: state === "ok" ? r.body : null,
      state,
      moderatorBody: state !== "ok" && ctx.moderator ? (r.originalBody && r.originalBody !== r.body ? `${r.body}\n\n(first version: ${r.originalBody})` : r.body) : null,
      createdAt: r.createdAt.toISOString(),
      editedAt: r.editedAt?.toISOString() ?? null,
      pinned: Boolean(r.pinnedAt) && state === "ok",
      replyCount: reply?._count._all ?? 0,
      lastReplyAt: reply?._max.createdAt?.toISOString() ?? null,
      reactions: (Object.keys(REACTIONS) as ReactionKey[]).flatMap((key) => {
        const c = counts.get(key);
        return c ? [{ key, ...c }] : [];
      }),
      attachments: state === "ok" ? r.attachments.map((a) => ({ id: a.id, filename: a.filename, contentType: a.contentType, sizeBytes: Number(a.sizeBytes) })) : [],
      reported: reported.has(r.id),
    };
  });
}

async function gate(actor: MajlisActor | null, conversationId: string) {
  const g = await authorizeConversation(actor, conversationId);
  if (!g || !actor) throw new MajlisError("This conversation is not available.", 404);
  return g;
}

/** The timeline: the latest top-level messages, pins, and what the actor may do. */
export async function conversationDetail(actor: MajlisActor, conversationId: string, title: string, now = new Date()): Promise<ConversationDetail> {
  const g = await gate(actor, conversationId);
  const { conversation, facts } = g;
  await touchParticipant(actor, conversation.id, conversation.kind);
  const ctx = await context(actor);
  const [rows, pinnedRows, participant, lastPost, memberCount] = await Promise.all([
    prisma.message.findMany({ where: { conversationId: conversation.id, parentMessageId: null }, orderBy: { sequence: "desc" }, take: PAGE + 1, select: ROW_SELECT }),
    prisma.message.findMany({ where: { conversationId: conversation.id, pinnedAt: { not: null }, deletedAt: null, removedAt: null }, orderBy: { pinnedAt: "desc" }, take: 5, select: ROW_SELECT }),
    prisma.conversationParticipant.findUnique({ where: { conversationId_principalId: { conversationId: conversation.id, principalId: actor.principalId } }, select: { lastReadSequence: true, leftAt: true } }),
    lastPostAt(actor, conversation.id),
    conversation.kind === "group" ? prisma.conversationParticipant.count({ where: { conversationId: conversation.id, leftAt: null } }) : Promise.resolve(null),
  ]);
  const page = rows.slice(0, PAGE).reverse();
  const post = mayPost(actor, { ...facts, participant: Boolean(participant && !participant.leftAt) }, { blocked: g.blocked, lastPostAt: lastPost, now });
  return {
    id: conversation.id,
    kind: conversation.kind,
    title,
    description: conversation.description,
    unread: 0,
    lastMessage: null,
    other: null,
    joined: conversation.kind !== "group" || Boolean(participant && !participant.leftAt),
    memberCount,
    canPost: post.ok,
    postNote: post.ok ? null : post.reason,
    canModerate: ctx.moderator,
    canPin: mayPin(actor, facts),
    slowModeSeconds: conversation.slowModeSeconds,
    lastReadSequence: Number(participant?.lastReadSequence ?? 0),
    pinned: await views(ctx, pinnedRows),
    messages: await views(ctx, page),
    hasEarlier: rows.length > PAGE,
    serverTime: now.toISOString(),
  };
}

export async function earlierMessages(actor: MajlisActor, conversationId: string, beforeSequence: number) {
  const { conversation } = await gate(actor, conversationId);
  if (!Number.isSafeInteger(beforeSequence) || beforeSequence < 1) throw new MajlisError("Invalid position.");
  const rows = await prisma.message.findMany({ where: { conversationId: conversation.id, parentMessageId: null, sequence: { lt: BigInt(beforeSequence) } }, orderBy: { sequence: "desc" }, take: PAGE + 1, select: ROW_SELECT });
  return { messages: await views(await context(actor), rows.slice(0, PAGE).reverse()), hasEarlier: rows.length > PAGE };
}

/** Short polling: everything in the conversation changed since `since`
 * (new, edited, deleted, removed, reacted, pinned or replied-to messages).
 * The window overlaps by a few seconds; the client merges by id. */
export async function pollConversation(actor: MajlisActor, conversationId: string, since: Date, now = new Date()): Promise<PollResult> {
  const { conversation } = await gate(actor, conversationId);
  const from = new Date(Math.max(since.getTime() - 3000, now.getTime() - 10 * 60_000));
  const rows = await prisma.message.findMany({ where: { conversationId: conversation.id, updatedAt: { gt: from } }, orderBy: { sequence: "asc" }, take: 200, select: ROW_SELECT });
  const latest = await prisma.conversation.findUnique({ where: { id: conversation.id }, select: { lastSequence: true } });
  return { changed: await views(await context(actor), rows), serverTime: now.toISOString(), lastSequence: Number(latest?.lastSequence ?? 0) };
}

export async function threadOf(actor: MajlisActor, parentId: string, now = new Date()): Promise<ThreadView> {
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(parentId)) throw new MajlisError("That thread could not be found.", 404);
  const parent = await prisma.message.findUnique({ where: { id: parentId }, select: ROW_SELECT });
  if (!parent || parent.parentMessageId) throw new MajlisError("That thread could not be found.", 404);
  await gate(actor, parent.conversationId);
  const ctx = await context(actor);
  const replies = await prisma.message.findMany({ where: { parentMessageId: parent.id }, orderBy: { sequence: "asc" }, take: 300, select: ROW_SELECT });
  const [parentView] = await views(ctx, [parent]);
  if (!parentView) throw new MajlisError("That thread could not be found.", 404);
  return { parent: parentView, replies: await views(ctx, replies), serverTime: now.toISOString() };
}

async function lastPostAt(actor: MajlisActor, conversationId: string) {
  const row = await prisma.message.findFirst({ where: { conversationId, senderPrincipalId: actor.principalId }, orderBy: { sequence: "desc" }, select: { createdAt: true } });
  return row?.createdAt ?? null;
}

export async function sendMessage(actor: MajlisActor, input: { conversationId: string; body: string; parentId?: string | null; attachmentIds?: string[]; clientId?: string }, now = new Date()) {
  const g = await gate(actor, input.conversationId);
  const { conversation } = g;
  const body = input.body.replace(/\r\n/g, "\n").trim();
  const attachmentIds = [...new Set(input.attachmentIds ?? [])].filter((id) => /^[A-Za-z0-9_-]{1,191}$/.test(id));
  if ((!body && !attachmentIds.length) || body.length > MESSAGE_MAX || attachmentIds.length > 5) throw new MajlisError(body.length > MESSAGE_MAX ? `Keep messages under ${MESSAGE_MAX} characters.` : "Write a message first.");
  const participant = await prisma.conversationParticipant.findUnique({ where: { conversationId_principalId: { conversationId: conversation.id, principalId: actor.principalId } }, select: { leftAt: true } });
  const check = mayPost(actor, { ...g.facts, participant: Boolean(participant && !participant.leftAt) }, { blocked: g.blocked, lastPostAt: await lastPostAt(actor, conversation.id), now });
  if (!check.ok) throw new MajlisError(check.reason, 403);
  let parentId: string | null = null;
  if (input.parentId) {
    const parent = await prisma.message.findUnique({ where: { id: input.parentId }, select: { id: true, conversationId: true, parentMessageId: true, removedAt: true, deletedAt: true } });
    if (!parent || parent.conversationId !== conversation.id || parent.parentMessageId || parent.removedAt || parent.deletedAt) throw new MajlisError("That thread is no longer open.");
    parentId = parent.id;
  }
  const clientMessageId = input.clientId && /^[A-Za-z0-9_-]{8,64}$/.test(input.clientId) ? `majlis:${input.clientId}` : `majlis:${randomUUID()}`;
  const existing = await prisma.message.findUnique({ where: { senderPrincipalId_clientMessageId: { senderPrincipalId: actor.principalId, clientMessageId } }, select: { id: true, conversationId: true } });
  if (existing) {
    if (existing.conversationId !== conversation.id) throw new MajlisError("Message key already used.", 409);
    return existing.id;
  }
  await touchParticipant(actor, conversation.id, conversation.kind);
  const message = await prisma.$transaction(async (tx) => {
    // The update locks the conversation row: sequences follow commit order (as Phase 1).
    const updated = await tx.conversation.update({ where: { id: conversation.id }, data: { lastSequence: { increment: 1 } }, select: { lastSequence: true } });
    const created = await tx.message.create({ data: { conversationId: conversation.id, senderPrincipalId: actor.principalId, sequence: updated.lastSequence, clientMessageId, body, parentMessageId: parentId } });
    if (attachmentIds.length) {
      const attached = await tx.messageAttachment.updateMany({ where: { id: { in: attachmentIds }, uploaderPrincipalId: actor.principalId, messageId: null, state: "READY", expiresAt: { gt: now } }, data: { messageId: created.id, state: "ATTACHED", expiresAt: null } });
      if (attached.count !== attachmentIds.length) throw new MajlisError("A file is no longer available. Attach it again.");
    }
    // A reply bumps its parent so other members' polls see the new reply count.
    if (parentId) await tx.message.update({ where: { id: parentId }, data: { updatedAt: now } });
    else await tx.conversationParticipant.updateMany({ where: { conversationId: conversation.id, principalId: actor.principalId, lastReadSequence: { lt: updated.lastSequence } }, data: { lastReadSequence: updated.lastSequence, lastReadAt: now } });
    return created;
  });
  for (const id of attachmentIds) await enqueueTargetPreview("message-file", id).catch(() => undefined);
  return message.id;
}

async function ownMessage(actor: MajlisActor, id: string) {
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(id)) throw new MajlisError("That message could not be found.", 404);
  const message = await prisma.message.findUnique({ where: { id }, select: { id: true, conversationId: true, senderPrincipalId: true, body: true, originalBody: true, removedAt: true, deletedAt: true, pinnedAt: true, parentMessageId: true } });
  if (!message) throw new MajlisError("That message could not be found.", 404);
  const g = await gate(actor, message.conversationId);
  return { message, g };
}

export async function editMessage(actor: MajlisActor, id: string, body: string, now = new Date()) {
  const { message } = await ownMessage(actor, id);
  if (!mayEditMessage(actor, message)) throw new MajlisError("You can only edit your own messages.", 403);
  const text = body.replace(/\r\n/g, "\n").trim();
  if (!text || text.length > MESSAGE_MAX) throw new MajlisError("Write a message first.");
  if (text === message.body) return;
  await prisma.message.update({ where: { id }, data: { body: text, editedAt: now, originalBody: message.originalBody ?? message.body } });
}

/** Soft delete by the author: the text is kept for moderators (deletedAt). */
export async function deleteMessage(actor: MajlisActor, id: string, now = new Date()) {
  const { message } = await ownMessage(actor, id);
  if (!mayEditMessage(actor, message)) throw new MajlisError("You can only delete your own messages.", 403);
  await prisma.message.update({ where: { id }, data: { deletedAt: now, pinnedAt: null } });
}

export async function toggleReaction(actor: MajlisActor, id: string, key: unknown, now = new Date()) {
  const reaction = ReactionKey.safeParse(key);
  if (!reaction.success) throw new MajlisError("Choose one of the reactions.");
  const { message } = await ownMessage(actor, id);
  if (message.removedAt || message.deletedAt || actor.sanctions.banned) throw new MajlisError("This message can't take reactions.");
  const where = { messageId_principalId_emoji: { messageId: id, principalId: actor.principalId, emoji: reaction.data } };
  const existing = await prisma.messageReaction.findUnique({ where, select: { id: true } });
  if (existing) await prisma.messageReaction.delete({ where: { id: existing.id } });
  else await prisma.messageReaction.create({ data: { messageId: id, principalId: actor.principalId, emoji: reaction.data } }).catch(() => undefined);
  await prisma.message.update({ where: { id }, data: { updatedAt: now } });
}

export async function setPinned(actor: MajlisActor, id: string, pinned: boolean, now = new Date()) {
  const { message, g } = await ownMessage(actor, id);
  if (!mayPin(actor, g.facts) || message.parentMessageId) throw new MajlisError("Only the team can pin messages here.", 403);
  if (pinned && (message.removedAt || message.deletedAt)) throw new MajlisError("That message can't be pinned.");
  await prisma.message.update({ where: { id }, data: pinned ? { pinnedAt: now, pinnedByPrincipalId: actor.principalId } : { pinnedAt: null, pinnedByPrincipalId: null } });
}

/** Move the actor's read marker forward (never back, never past the end). */
export async function markRead(actor: MajlisActor, conversationId: string, sequence: number, now = new Date()) {
  const { conversation } = await gate(actor, conversationId);
  if (!Number.isSafeInteger(sequence) || sequence < 0) return;
  const target = BigInt(Math.min(sequence, Number(conversation.lastSequence)));
  await prisma.conversationParticipant.updateMany({ where: { conversationId: conversation.id, principalId: actor.principalId, lastReadSequence: { lt: target } }, data: { lastReadSequence: target, lastReadAt: now } });
}

/** Total unread across the actor's Majlis conversations, for the nav badge.
 * Driven by each participant row's read marker (lastReadSequence): only
 * conversations whose latest sequence is past the marker are counted, so a
 * quiet Majlis costs one query. Muted conversations and messages from members
 * the actor blocked, was blocked by, or muted are left out (as in the list). */
export async function unreadTotal(actor: MajlisActor, now = new Date()) {
  const rows = await prisma.conversationParticipant.findMany({
    where: { principalId: actor.principalId, leftAt: null, OR: [{ mutedUntil: null }, { mutedUntil: { lte: now } }], conversation: { contextType: "MAJLIS", archivedAt: null } },
    select: { conversationId: true, lastReadSequence: true, conversation: { select: { lastSequence: true } } },
  });
  const active = rows.filter((r) => BigInt(r.conversation.lastSequence) > BigInt(r.lastReadSequence));
  if (!active.length) return 0;
  const ctx = await context(actor);
  const hidden = [...ctx.hiddenPrincipals];
  const counts = await Promise.all(
    active.map((r) =>
      prisma.message.count({ where: { conversationId: r.conversationId, sequence: { gt: r.lastReadSequence }, parentMessageId: null, deletedAt: null, removedAt: null, senderPrincipalId: { notIn: [actor.principalId, ...hidden] } } }),
    ),
  );
  return counts.reduce((a, b) => a + b, 0);
}
