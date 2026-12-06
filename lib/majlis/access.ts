import "server-only";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { getCurrentAdmin } from "@/lib/auth/admin-session";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import type { StaffActorRole } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { teacherProgressCohorts } from "@/lib/lms/student-progress";
import { sirahStudentCohortAccess } from "@/lib/lms/access";
import { listEnrolledStudents } from "@/services/sirah-classroom-email.service";
import { mayRead, type Actor, type ConversationFacts, type Sanctions } from "./rules";
import { MAJLIS_CONTEXT, MAJLIS_TYPE, SpaceKind } from "./types";

/* Who is in the Majlis, built only from the existing server-side rules:
 *   staff    getSirahWorkspaceAccess(): Super Admin (env), Manager, Community Lead
 *   teacher  an ACTIVE ZoomHost with this account's email that hosts sessions
 *   student  the classroom's paid + active rule (sirahStudentCohortAccess)
 * The client never supplies an identity; everything is read from the signed
 * session. Sanctions come from ModerationAction (Majlis only, never the
 * account itself). */

const SUPER_ADMIN_KEY = "system:super-admin";
/** actorRole: the staff role that actually acts (Admin is distinct from the
 * env Super Admin even though both hold the SUPER_ADMIN staff tier), for the
 * audit log. Null for teachers and students. */
export type MajlisActor = Actor & { name: string; email: string; actorRole?: StaffActorRole | null };

export class MajlisError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

async function principalFor(userId: string | null) {
  if (!userId) return prisma.messagingPrincipal.upsert({ where: { principalKey: SUPER_ADMIN_KEY }, update: {}, create: { principalKey: SUPER_ADMIN_KEY } });
  return prisma.messagingPrincipal.upsert({ where: { userId }, update: {}, create: { userId, principalKey: `user:${userId}` } });
}

export async function sanctionsFor(principalId: string, now = new Date()): Promise<Sanctions> {
  const rows = await prisma.moderationAction.findMany({
    where: { targetPrincipalId: principalId, action: { in: ["BAN_USER", "MUTE_USER"] }, liftedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { action: true, expiresAt: true },
  });
  const mutes = rows.filter((r) => r.action === "MUTE_USER");
  return {
    banned: rows.some((r) => r.action === "BAN_USER"),
    // An open-ended mute reads as far in the future.
    mutedUntil: mutes.length ? new Date(Math.max(...mutes.map((m) => (m.expiresAt ?? new Date(8.64e15)).getTime()))) : null,
  };
}

/** The signed-in Majlis member, or null (not signed in, or not a member). A
 * banned member is returned with sanctions.banned so pages can explain. */
export async function majlisActor(now = new Date()): Promise<MajlisActor | null> {
  const [identity, admin, access] = await Promise.all([getSessionIdentity(), getCurrentAdmin(), getSirahWorkspaceAccess()]);
  // The env Super Admin, when no conflicting user is signed in (as Phase 1 messaging).
  if (access?.superAdmin && admin && (!identity || identity.email.trim().toLowerCase() === admin.email.trim().toLowerCase())) {
    const principal = await principalFor(identity?.id ?? null);
    return { principalId: principal.id, userId: identity?.id ?? null, name: identity?.fullName ?? "The Global Awakening team", email: admin.email, staff: "SUPER_ADMIN", actorRole: "SUPER_ADMIN", teacher: false, cohortId: null, teaches: [], sanctions: { banned: false, mutedUntil: null } };
  }
  if (!identity) return null;
  // A delegated Admin holds the SUPER_ADMIN staff tier as their own account
  // (own principal, never the env Super Admin's). The env Super Admin cookie
  // beside a different signed-in account grants that account nothing.
  const staff = access && !access.superAdmin ? access.role : null;
  const actorRole = access && !access.superAdmin ? access.actor.role : null;
  const [teaches, student] = await Promise.all([teacherProgressCohorts(identity), staff ? null : sirahStudentCohortAccess(identity.id, now)]);
  if (!staff && !teaches.length && !student?.allowed) return null;
  const principal = await principalFor(identity.id);
  // Staff are never sanctioned out of moderating.
  const sanctions = staff ? { banned: false, mutedUntil: null } : await sanctionsFor(principal.id, now);
  return {
    principalId: principal.id,
    userId: identity.id,
    name: identity.fullName,
    email: identity.email,
    staff,
    actorRole,
    teacher: teaches.length > 0,
    cohortId: student?.cohortId ?? null,
    teaches,
    sanctions,
  };
}

/** A member who may use the Majlis now (not banned). */
export async function requireMember() {
  const actor = await majlisActor();
  if (!actor || actor.sanctions.banned) return null;
  return actor;
}

/** Every user who is currently a member: one batched pass for the directory. */
export async function memberUserIds(now = new Date()): Promise<Map<string, "student" | "teacher" | "staff">> {
  const [students, staff, hosts] = await Promise.all([
    listEnrolledStudents(now),
    prisma.user.findMany({ where: { status: "ACTIVE", role: { in: ["SIRAH_REVIEWER", "SIRAH_VIEWER"] } }, select: { id: true } }),
    prisma.zoomHost.findMany({ where: { active: true, sessions: { some: {} } }, select: { email: true } }),
  ]);
  const teachers = hosts.length
    ? await prisma.user.findMany({ where: { status: "ACTIVE", email: { in: hosts.map((h) => h.email.trim().toLowerCase()) } }, select: { id: true } })
    : [];
  const out = new Map<string, "student" | "teacher" | "staff">();
  for (const s of students) out.set(s.id, "student");
  for (const t of teachers) out.set(t.id, "teacher");
  for (const s of staff) out.set(s.id, "staff");
  return out;
}

/** Is this one user a member right now? (A DM target, a profile page.) */
export async function memberKind(userId: string, now = new Date()): Promise<"student" | "teacher" | "staff" | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, status: true } });
  if (!user || user.status !== "ACTIVE") return null;
  if (user.role === "SIRAH_REVIEWER" || user.role === "SIRAH_VIEWER") return "staff";
  if ((await teacherProgressCohorts(user)).length) return "teacher";
  return (await sirahStudentCohortAccess(user.id, now)).allowed ? "student" : null;
}

export const BADGE: Record<"student" | "teacher" | "staff", string | null> = { student: null, teacher: "Teacher", staff: "Team" };

/** Is the user banned from the Majlis? (A banned member drops out of the directory and DMs.) */
export async function bannedUserIds(userIds: string[], now = new Date()) {
  if (!userIds.length) return new Set<string>();
  const principals = await prisma.messagingPrincipal.findMany({ where: { userId: { in: userIds } }, select: { id: true, userId: true } });
  if (!principals.length) return new Set<string>();
  const bans = await prisma.moderationAction.findMany({
    where: { targetPrincipalId: { in: principals.map((p) => p.id) }, action: "BAN_USER", liftedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { targetPrincipalId: true },
  });
  const banned = new Set(bans.map((b) => b.targetPrincipalId));
  return new Set(principals.filter((p) => banned.has(p.id)).map((p) => p.userId!));
}

/* ---------- conversations ---------- */

export type MajlisConversation = {
  id: string;
  type: string;
  kind: SpaceKind;
  title: string | null;
  description: string | null;
  contextId: string | null;
  postingPolicy: string;
  slowModeSeconds: number | null;
  archivedAt: Date | null;
  lastSequence: bigint;
};

const CONVERSATION_SELECT = { id: true, type: true, kind: true, title: true, description: true, contextType: true, contextId: true, postingPolicy: true, slowModeSeconds: true, archivedAt: true, lastSequence: true } as const;

/** A Majlis conversation (never a Phase 1 staff-student one) or null. */
export async function loadConversation(id: string): Promise<MajlisConversation | null> {
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(id)) return null;
  const row = await prisma.conversation.findUnique({ where: { id }, select: CONVERSATION_SELECT });
  if (!row || row.contextType !== MAJLIS_CONTEXT || (row.type !== MAJLIS_TYPE.space && row.type !== MAJLIS_TYPE.dm)) return null;
  const kind = SpaceKind.safeParse(row.kind);
  if (!kind.success) return null;
  return { ...row, kind: kind.data };
}

export async function participantRow(conversationId: string, principalId: string) {
  return prisma.conversationParticipant.findUnique({
    where: { conversationId_principalId: { conversationId, principalId } },
    select: { id: true, lastReadSequence: true, leftAt: true, mutedUntil: true, role: true },
  });
}

export function factsOf(c: MajlisConversation, participant: { leftAt: Date | null } | null): ConversationFacts {
  return {
    kind: c.kind,
    archived: Boolean(c.archivedAt),
    cohortId: c.kind === "group" ? c.contextId : null,
    staffOnlyPosting: c.postingPolicy === "STAFF",
    slowModeSeconds: c.slowModeSeconds,
    participant: Boolean(participant && !participant.leftAt),
  };
}

/** The policy gate every conversation read goes through. */
export async function authorizeConversation(actor: MajlisActor | null, conversationId: string) {
  if (!actor) return null;
  const conversation = await loadConversation(conversationId);
  if (!conversation) return null;
  const participant = await participantRow(conversation.id, actor.principalId);
  const facts = factsOf(conversation, participant);
  if (!mayRead(actor, facts)) return null;
  // A DM is closed once either member blocks the other.
  const blocked = conversation.kind === "dm" ? await dmBlocked(actor, conversation.id) : false;
  return { conversation, participant, facts, blocked };
}

/** The other member of a DM, if any. */
export async function dmOther(actor: MajlisActor, conversationId: string) {
  const rows = await prisma.conversationParticipant.findMany({ where: { conversationId, principalId: { not: actor.principalId } }, select: { principalId: true } });
  if (!rows.length) return null;
  const principal = await prisma.messagingPrincipal.findUnique({ where: { id: rows[0].principalId }, select: { id: true, userId: true } });
  return principal;
}

export async function isBlockedEitherWay(a: string, b: string) {
  const row = await prisma.memberRestriction.findFirst({
    where: { kind: "BLOCK", OR: [{ userId: a, targetUserId: b }, { userId: b, targetUserId: a }] },
    select: { id: true },
  });
  return Boolean(row);
}

async function dmBlocked(actor: MajlisActor, conversationId: string) {
  if (!actor.userId) return false;
  const other = await dmOther(actor, conversationId);
  return other?.userId ? isBlockedEitherWay(actor.userId, other.userId) : false;
}

/** Users the actor blocked or was blocked by, and users the actor muted. */
export async function restrictionsFor(userId: string | null) {
  if (!userId) return { hidden: new Set<string>(), muted: new Set<string>(), blockedByMe: new Set<string>() };
  const rows = await prisma.memberRestriction.findMany({ where: { OR: [{ userId }, { targetUserId: userId, kind: "BLOCK" }] }, select: { userId: true, targetUserId: true, kind: true } });
  const hidden = new Set<string>();
  const muted = new Set<string>();
  const blockedByMe = new Set<string>();
  for (const r of rows) {
    if (r.kind === "BLOCK") {
      hidden.add(r.userId === userId ? r.targetUserId : r.userId);
      if (r.userId === userId) blockedByMe.add(r.targetUserId);
    } else if (r.userId === userId) muted.add(r.targetUserId);
  }
  return { hidden, muted, blockedByMe };
}

/** Append-only audit trail (ModerationAuditLog). Nothing ever updates or deletes it. */
export async function audit(actor: { principalId: string | null; label: string; email?: string | null; role?: StaffActorRole | null }, action: string, subjectType: string, subjectId: string, detail?: Record<string, unknown>) {
  // Staff actions also carry the actor's role and email (admin activity log).
  if (actor.role) {
    await recordAdminAction(
      { role: actor.role, id: actor.principalId ?? "-", email: actor.email ?? null, userId: null, label: actor.label },
      { action, targetType: subjectType, targetId: subjectId, details: detail, actorLabel: actor.label },
    );
    return;
  }
  await prisma.moderationAuditLog.create({
    data: { actorPrincipalId: actor.principalId, actorLabel: actor.label.slice(0, 191), action, subjectType, subjectId, detail: detail ? JSON.stringify(detail).slice(0, 4000) : null },
  });
}
