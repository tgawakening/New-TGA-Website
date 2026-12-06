import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { audit, authorizeConversation, bannedUserIds, factsOf, isBlockedEitherWay, loadConversation, MajlisError, memberKind, restrictionsFor, type MajlisActor } from "./access";
import { mayConfigure, mayModerate, mayRead, mayStartDm, SLOW_MODE_CHOICES } from "./rules";
import { displayNames } from "./profiles";
import { MAJLIS_CONTEXT, MAJLIS_TYPE, SPACE_KEY, SPACE_META, SpaceKind, type ConversationSummary } from "./types";

/* Spaces, groups and member DMs (Part B). Every Majlis conversation carries
 * contextType "MAJLIS", which the Phase 1 staff-student messaging never
 * accepts (its authorizeDirect requires type DIRECT + contextType COHORT), so
 * the two systems cannot see each other's conversations. */

const OPEN_SPACES = ["noticeboard", "salam", "barakah"] as const;

/** The three standing spaces, created once (directKey is unique). */
export async function ensureDefaultSpaces() {
  const existing = await prisma.conversation.findMany({ where: { directKey: { in: OPEN_SPACES.map((s) => SPACE_KEY(s)) } }, select: { directKey: true } });
  const have = new Set(existing.map((e) => e.directKey));
  for (const kind of OPEN_SPACES) {
    if (have.has(SPACE_KEY(kind))) continue;
    const meta = SPACE_META[kind];
    await prisma.conversation
      .create({ data: { type: MAJLIS_TYPE.space, contextType: MAJLIS_CONTEXT, kind, title: meta.title, description: meta.description, directKey: SPACE_KEY(kind), postingPolicy: meta.staffOnly ? "STAFF" : "MEMBERS" } })
      .catch(() => undefined); // created concurrently by another request
  }
}

/** Unread top-level messages after a read position, not counting your own or hidden members'. */
async function unreadCount(conversationId: string, after: bigint, principalId: string, hiddenPrincipals: string[]) {
  return prisma.message.count({
    where: { conversationId, sequence: { gt: after }, parentMessageId: null, deletedAt: null, removedAt: null, senderPrincipalId: { notIn: [principalId, ...hiddenPrincipals] } },
  });
}

async function principalsOfUsers(userIds: Iterable<string>) {
  const ids = [...userIds];
  if (!ids.length) return [] as string[];
  return (await prisma.messagingPrincipal.findMany({ where: { userId: { in: ids } }, select: { id: true } })).map((p) => p.id);
}

export async function listConversations(actor: MajlisActor): Promise<{ spaces: ConversationSummary[]; groups: ConversationSummary[]; dms: ConversationSummary[] }> {
  await ensureDefaultSpaces();
  const restrictions = await restrictionsFor(actor.userId);
  const hiddenPrincipals = await principalsOfUsers(new Set([...restrictions.hidden, ...restrictions.muted]));
  const [spaces, memberships] = await Promise.all([
    prisma.conversation.findMany({ where: { contextType: MAJLIS_CONTEXT, type: MAJLIS_TYPE.space, archivedAt: null }, orderBy: { createdAt: "asc" }, take: 200 }),
    prisma.conversationParticipant.findMany({ where: { principalId: actor.principalId }, select: { conversationId: true, lastReadSequence: true, leftAt: true } }),
  ]);
  const mine = new Map(memberships.map((m) => [m.conversationId, m]));
  const dmIds = memberships.filter((m) => !m.leftAt).map((m) => m.conversationId);
  const dms = dmIds.length ? await prisma.conversation.findMany({ where: { id: { in: dmIds }, contextType: MAJLIS_CONTEXT, type: MAJLIS_TYPE.dm, archivedAt: null } }) : [];

  const all = [...spaces, ...dms];
  const ids = all.map((c) => c.id);
  const [lasts, counts, otherRows] = await Promise.all([
    Promise.all(ids.map((id) => prisma.message.findFirst({ where: { conversationId: id, parentMessageId: null, deletedAt: null, removedAt: null, senderPrincipalId: { notIn: hiddenPrincipals } }, orderBy: { sequence: "desc" }, select: { body: true, createdAt: true, senderPrincipalId: true } }))),
    prisma.conversationParticipant.groupBy({ by: ["conversationId"], where: { conversationId: { in: spaces.filter((s) => s.kind === "group").map((s) => s.id) }, leftAt: null }, _count: { _all: true } }),
    dms.length ? prisma.conversationParticipant.findMany({ where: { conversationId: { in: dms.map((d) => d.id) }, principalId: { not: actor.principalId } }, select: { conversationId: true, principalId: true } }) : [],
  ]);
  const lastBy = new Map(ids.map((id, i) => [id, lasts[i]]));
  const memberCount = new Map(counts.map((c) => [c.conversationId, c._count._all]));
  const principals = await prisma.messagingPrincipal.findMany({ where: { id: { in: [...new Set([...otherRows.map((o) => o.principalId), ...lasts.flatMap((l) => (l ? [l.senderPrincipalId] : []))])] } }, select: { id: true, userId: true } });
  const userOf = new Map(principals.map((p) => [p.id, p.userId]));
  const names = await displayNames(principals.flatMap((p) => (p.userId ? [p.userId] : [])));
  const nameOfPrincipal = (id: string) => {
    const userId = userOf.get(id);
    return userId ? (names.get(userId) ?? "A member") : "The Global Awakening team";
  };
  const otherOf = new Map(otherRows.map((o) => [o.conversationId, o.principalId]));

  const summaries = await Promise.all(
    all.map(async (c): Promise<ConversationSummary | null> => {
      const kind = SpaceKind.safeParse(c.kind);
      if (!kind.success) return null;
      const membership = mine.get(c.id) ?? null;
      const facts = factsOf({ ...c, kind: kind.data }, membership);
      if (!mayRead(actor, facts)) return null;
      const otherPrincipal = otherOf.get(c.id);
      const otherUser = otherPrincipal ? userOf.get(otherPrincipal) : null;
      if (kind.data === "dm" && otherUser && restrictions.hidden.has(otherUser) && !restrictions.blockedByMe.has(otherUser)) return null;
      const joined = kind.data === "group" ? facts.participant : true;
      const last = lastBy.get(c.id);
      return {
        id: c.id,
        kind: kind.data,
        title: kind.data === "dm" ? (otherPrincipal ? nameOfPrincipal(otherPrincipal) : "Conversation") : (c.title ?? "Group"),
        description: c.description,
        unread: joined ? await unreadCount(c.id, membership?.leftAt ? c.lastSequence : (membership?.lastReadSequence ?? BigInt(0)), actor.principalId, hiddenPrincipals) : 0,
        lastMessage: last ? { author: nameOfPrincipal(last.senderPrincipalId), body: last.body.slice(0, 140), at: last.createdAt.toISOString() } : null,
        other: otherUser ? { userId: otherUser, name: nameOfPrincipal(otherPrincipal!) } : null,
        joined,
        memberCount: kind.data === "group" ? (memberCount.get(c.id) ?? 0) : null,
      };
    }),
  );
  const shown = summaries.filter((s): s is ConversationSummary => Boolean(s));
  const order = (k: SpaceKind) => ["noticeboard", "salam", "barakah"].indexOf(k);
  const recent = (s: ConversationSummary) => (s.lastMessage ? Date.parse(s.lastMessage.at) : 0);
  return {
    spaces: shown.filter((s) => s.kind !== "group" && s.kind !== "dm").sort((a, b) => order(a.kind) - order(b.kind)),
    groups: shown.filter((s) => s.kind === "group").sort((a, b) => Number(b.joined) - Number(a.joined) || a.title.localeCompare(b.title)),
    dms: shown.filter((s) => s.kind === "dm").sort((a, b) => recent(b) - recent(a)),
  };
}

/** Make sure an open space or a joined group has the actor's participant row (for read tracking). */
export async function touchParticipant(actor: MajlisActor, conversationId: string, kind: SpaceKind) {
  if (kind === "dm" || kind === "group") return;
  await prisma.conversationParticipant
    .upsert({ where: { conversationId_principalId: { conversationId, principalId: actor.principalId } }, update: {}, create: { conversationId, principalId: actor.principalId, role: actor.staff ? "STAFF" : "MEMBER" } })
    .catch(() => undefined);
}

export async function joinGroup(actor: MajlisActor, conversationId: string, join: boolean) {
  const gate = await authorizeConversation(actor, conversationId);
  if (!gate || gate.conversation.kind !== "group") throw new MajlisError("That group could not be found.", 404);
  if (join) {
    await prisma.conversationParticipant.upsert({
      where: { conversationId_principalId: { conversationId, principalId: actor.principalId } },
      update: { leftAt: null, lastReadSequence: gate.conversation.lastSequence },
      create: { conversationId, principalId: actor.principalId, role: actor.staff ? "STAFF" : "MEMBER", lastReadSequence: gate.conversation.lastSequence },
    });
  } else {
    await prisma.conversationParticipant.updateMany({ where: { conversationId, principalId: actor.principalId, leftAt: null }, data: { leftAt: new Date() } });
  }
}

/** Staff create groups by field, interest or cohort. */
export async function createGroup(actor: MajlisActor, input: { title: string; description: string; cohortId: string | null }) {
  if (!mayConfigure(actor)) throw new MajlisError("Only the team can create groups.", 403);
  const title = input.title.trim();
  if (title.length < 3 || title.length > 80) throw new MajlisError("Give the group a name of 3 to 80 characters.");
  const description = input.description.trim().slice(0, 500) || null;
  const cohortId = input.cohortId && /^[A-Za-z0-9_.-]{1,191}$/.test(input.cohortId) ? input.cohortId : null;
  const group = await prisma.conversation.create({
    data: { type: MAJLIS_TYPE.space, contextType: MAJLIS_CONTEXT, contextId: cohortId, kind: "group", title, description, createdByPrincipalId: actor.principalId, participants: { create: [{ principalId: actor.principalId, role: "STAFF" }] } },
    select: { id: true },
  });
  await audit({ principalId: actor.principalId, label: actor.name, email: actor.email, role: actor.actorRole }, "GROUP_CREATED", "conversation", group.id, { title, cohortId });
  return group.id;
}

export async function setSlowMode(actor: MajlisActor, conversationId: string, seconds: number) {
  if (!mayModerate(actor)) throw new MajlisError("Only the team can change slow mode.", 403);
  if (!(SLOW_MODE_CHOICES as readonly number[]).includes(seconds)) throw new MajlisError("Choose one of the slow mode options.");
  const conversation = await loadConversation(conversationId);
  if (!conversation || conversation.kind === "dm") throw new MajlisError("That space could not be found.", 404);
  await prisma.conversation.update({ where: { id: conversation.id }, data: { slowModeSeconds: seconds || null } });
  await audit({ principalId: actor.principalId, label: actor.name, email: actor.email, role: actor.actorRole }, "SLOW_MODE", "conversation", conversation.id, { from: conversation.slowModeSeconds, to: seconds || null });
}

/** Open (or find) the DM between the actor and another member. */
export async function openDm(actor: MajlisActor, targetUserId: string) {
  if (!actor.userId || !/^[A-Za-z0-9_-]{1,191}$/.test(targetUserId)) throw new MajlisError("That member could not be found.", 404);
  const [kind, profile, blocked, banned] = await Promise.all([
    memberKind(targetUserId),
    prisma.memberProfile.findUnique({ where: { userId: targetUserId }, select: { visibility: true } }),
    isBlockedEitherWay(actor.userId, targetUserId),
    bannedUserIds([targetUserId]),
  ]);
  const findable = profile?.visibility === "members";
  const ok = mayStartDm(actor, { userId: targetUserId, member: Boolean(kind) && !banned.has(targetUserId), findable: findable || kind === "staff" || kind === "teacher", blocked });
  if (!ok) throw new MajlisError(blocked ? "You can't message this member." : "That member could not be found.", 404);
  const [me, them] = await Promise.all([
    prisma.messagingPrincipal.upsert({ where: { userId: actor.userId }, update: {}, create: { userId: actor.userId, principalKey: `user:${actor.userId}` } }),
    prisma.messagingPrincipal.upsert({ where: { userId: targetUserId }, update: {}, create: { userId: targetUserId, principalKey: `user:${targetUserId}` } }),
  ]);
  const directKey = `majlis:dm:${createHash("sha256").update([me.id, them.id].sort().join(":")).digest("hex").slice(0, 48)}`;
  const conversation = await prisma.conversation.upsert({
    where: { directKey },
    update: {},
    create: { type: MAJLIS_TYPE.dm, contextType: MAJLIS_CONTEXT, kind: "dm", directKey, participants: { create: [{ principalId: me.id, role: "MEMBER" }, { principalId: them.id, role: "MEMBER" }] } },
    select: { id: true },
  });
  // Re-opening a DM you had left brings it back to your list.
  await prisma.conversationParticipant.updateMany({ where: { conversationId: conversation.id, principalId: me.id, leftAt: { not: null } }, data: { leftAt: null } });
  return conversation.id;
}

/** Mute notifications from a conversation for a while (or unmute). */
export async function muteConversation(actor: MajlisActor, conversationId: string, hours: number | null) {
  const gate = await authorizeConversation(actor, conversationId);
  if (!gate) throw new MajlisError("That conversation could not be found.", 404);
  const until = hours ? new Date(Date.now() + Math.min(hours, 24 * 365) * 3600_000) : null;
  await touchParticipant(actor, conversationId, gate.conversation.kind);
  await prisma.conversationParticipant.updateMany({ where: { conversationId, principalId: actor.principalId }, data: { mutedUntil: until } });
}
