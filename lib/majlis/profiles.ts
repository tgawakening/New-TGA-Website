import "server-only";
import { prisma } from "@/lib/prisma";
import { BADGE, bannedUserIds, MajlisError, memberKind, memberUserIds, restrictionsFor, type MajlisActor } from "./access";
import { mayModerate } from "./rules";
import { parseInterests, ProfileInput, type MemberCardData, type ProfileForm } from "./types";

/* Member profiles and the directory (Part A). A private profile is never
 * listed and never shown to another member; staff moderators may still open
 * it. Blocked members are hidden from each other everywhere. */

type ProfileRow = { userId: string; displayName: string | null; field: string | null; interests: string | null; bio: string | null; visibility: string; website: string | null; linkedin: string | null; location: string | null };

function card(row: ProfileRow | null, user: { id: string; fullName: string }, kind: "student" | "teacher" | "staff", actor: MajlisActor, restrictions: Awaited<ReturnType<typeof restrictionsFor>>): MemberCardData {
  return {
    userId: user.id,
    name: row?.displayName?.trim() || user.fullName,
    field: row?.field?.trim() || null,
    interests: parseInterests(row?.interests ?? null),
    bio: row?.bio?.trim() || null,
    location: row?.location?.trim() || null,
    website: row?.website || null,
    linkedin: row?.linkedin || null,
    badge: BADGE[kind],
    isSelf: user.id === actor.userId,
    blocked: restrictions.blockedByMe.has(user.id),
    muted: restrictions.muted.has(user.id),
  };
}

export async function myProfile(actor: MajlisActor): Promise<ProfileForm> {
  const row = actor.userId ? await prisma.memberProfile.findUnique({ where: { userId: actor.userId } }) : null;
  return {
    displayName: row?.displayName ?? "",
    field: row?.field ?? "",
    interests: parseInterests(row?.interests ?? null),
    bio: row?.bio ?? "",
    visibility: row?.visibility === "private" ? "private" : "members",
    website: row?.website ?? "",
    linkedin: row?.linkedin ?? "",
    location: row?.location ?? "",
  };
}

export async function saveProfile(actor: MajlisActor, input: unknown) {
  if (!actor.userId) throw new MajlisError("Only member accounts have a profile.");
  const parsed = ProfileInput.safeParse(input);
  if (!parsed.success) throw new MajlisError(parsed.error.issues[0]?.message ?? "Check your profile and try again.");
  const p = parsed.data;
  const data = {
    displayName: p.displayName || null,
    field: p.field || null,
    interests: p.interests.length ? JSON.stringify([...new Set(p.interests.map((i) => i.slice(0, 40)))]) : null,
    bio: p.bio || null,
    visibility: p.visibility,
    website: p.website || null,
    linkedin: p.linkedin || null,
    location: p.location || null,
  };
  await prisma.memberProfile.upsert({ where: { userId: actor.userId }, update: data, create: { userId: actor.userId, ...data } });
}

export type DirectoryQuery = { q: string | null; field: string | null; interest: string | null };
export type DirectoryData = { members: MemberCardData[]; fields: string[]; interests: string[]; total: number };

/** The directory: members with a members-visible profile, never private ones,
 * never anyone blocked either way, never a banned member. */
export async function directory(actor: MajlisActor, query: DirectoryQuery, now = new Date()): Promise<DirectoryData> {
  const [members, restrictions] = await Promise.all([memberUserIds(now), restrictionsFor(actor.userId)]);
  const profiles = await prisma.memberProfile.findMany({ where: { visibility: "members", userId: { in: [...members.keys()] } }, orderBy: { updatedAt: "desc" }, take: 2000 });
  const banned = await bannedUserIds(profiles.map((p) => p.userId), now);
  const visible = profiles.filter((p) => !restrictions.hidden.has(p.userId) && !banned.has(p.userId));
  const users = await prisma.user.findMany({ where: { id: { in: visible.map((p) => p.userId) } }, select: { id: true, fullName: true } });
  const byId = new Map(users.map((u) => [u.id, u]));
  const all = visible.flatMap((p) => {
    const user = byId.get(p.userId);
    return user ? [card(p, user, members.get(p.userId)!, actor, restrictions)] : [];
  });
  const fields = [...new Set(all.map((m) => m.field).filter((f): f is string => Boolean(f)))].sort((a, b) => a.localeCompare(b));
  const interests = [...new Set(all.flatMap((m) => m.interests.map((i) => i.toLowerCase())))].sort().slice(0, 40);
  const q = query.q?.trim().toLowerCase();
  const shown = all.filter((m) => {
    if (query.field && m.field?.toLowerCase() !== query.field.toLowerCase()) return false;
    if (query.interest && !m.interests.some((i) => i.toLowerCase() === query.interest!.toLowerCase())) return false;
    if (q && ![m.name, m.field ?? "", m.bio ?? "", m.location ?? "", ...m.interests].some((v) => v.toLowerCase().includes(q))) return false;
    return true;
  });
  // You first, then by name.
  shown.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.name.localeCompare(b.name));
  return { members: shown.slice(0, 200), fields, interests, total: all.length };
}

/** One member's card, or null when the viewer may not see it. */
export async function memberCard(actor: MajlisActor, userId: string, now = new Date()): Promise<MemberCardData | null> {
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(userId)) return null;
  const [kind, restrictions, row, user] = await Promise.all([
    memberKind(userId, now),
    restrictionsFor(actor.userId),
    prisma.memberProfile.findUnique({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true } }),
  ]);
  if (!kind || !user) return null;
  const self = userId === actor.userId;
  if (!self && !mayModerate(actor)) {
    if (restrictions.hidden.has(userId) && !restrictions.blockedByMe.has(userId)) return null;
    if (!row || row.visibility !== "members") return null;
    if ((await bannedUserIds([userId], now)).has(userId)) return null;
  }
  return card(row, user, kind, actor, restrictions);
}

/** Display names for a set of users: the profile's display name, else the account name. */
export async function displayNames(userIds: string[]) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return new Map<string, string>();
  const [users, profiles] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }),
    prisma.memberProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, displayName: true } }),
  ]);
  const display = new Map(profiles.map((p) => [p.userId, p.displayName?.trim() || null]));
  return new Map(users.map((u) => [u.id, display.get(u.id) || u.fullName]));
}

/** Block or mute another member (or undo it). */
export async function setRestriction(actor: MajlisActor, targetUserId: string, kind: "BLOCK" | "MUTE", on: boolean) {
  if (!actor.userId || !/^[A-Za-z0-9_-]{1,191}$/.test(targetUserId) || targetUserId === actor.userId) throw new MajlisError("That member could not be found.");
  if (on) {
    if (!(await memberKind(targetUserId))) throw new MajlisError("That member could not be found.");
    await prisma.memberRestriction.upsert({
      where: { userId_targetUserId_kind: { userId: actor.userId, targetUserId, kind } },
      update: {},
      create: { userId: actor.userId, targetUserId, kind },
    });
  } else {
    await prisma.memberRestriction.deleteMany({ where: { userId: actor.userId, targetUserId, kind } });
  }
}
