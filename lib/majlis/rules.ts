import type { MajlisRole, SpaceKind } from "./types";

/* The Majlis rules as pure functions over facts the server has already
 * loaded. lib/majlis/access.ts gathers the facts; every page, action and API
 * route goes through it. Kept free of I/O so the rules are unit-tested
 * directly (scripts/test-majlis-policy.ts).
 *
 *   members   adults with a current place in the community: an enrolled
 *             student (paid + active), a teacher, or staff.
 *   spaces    every member may read; members post in the spaces they belong
 *             to; the Noticeboard is staff-only for posting.
 *   DMs       member to member. Either side's BLOCK closes it both ways.
 *   staff     Super Admin, Manager, Community Lead: may moderate everywhere.
 *   sanctions a Majlis ban removes access; a Majlis mute stops posting. */

export type Sanctions = { banned: boolean; mutedUntil: Date | null };

export type Actor = {
  principalId: string;
  userId: string | null;
  staff: MajlisRole | null;
  teacher: boolean;
  /** The cohort a student member belongs to (null for staff / teachers). */
  cohortId: string | null;
  /** Cohorts a teacher teaches. */
  teaches: string[];
  sanctions: Sanctions;
};

export type ConversationFacts = {
  kind: SpaceKind;
  archived: boolean;
  /** For a cohort group: the cohort it belongs to. */
  cohortId: string | null;
  staffOnlyPosting: boolean;
  slowModeSeconds: number | null;
  /** The actor holds an active participant row. */
  participant: boolean;
};

export const mayModerate = (actor: Actor | null) => Boolean(actor?.staff);

/** May the actor see this conversation at all? */
export function mayRead(actor: Actor | null, c: ConversationFacts): boolean {
  if (!actor || actor.sanctions.banned || c.archived) return false;
  if (c.kind === "dm") return c.participant;
  if (c.kind === "group" && c.cohortId) {
    // A cohort group: its students, its teachers, and staff.
    return mayModerate(actor) || actor.cohortId === c.cohortId || actor.teaches.includes(c.cohortId);
  }
  return true;
}

export type PostCheck = { ok: true } | { ok: false; reason: string };

/** May the actor post here now? lastPostAt: their latest post in this conversation. */
export function mayPost(actor: Actor | null, c: ConversationFacts, opts: { blocked: boolean; lastPostAt: Date | null; now: Date }): PostCheck {
  if (!actor || !mayRead(actor, c)) return { ok: false, reason: "This conversation is not available." };
  const muted = actor.sanctions.mutedUntil && actor.sanctions.mutedUntil > opts.now;
  if (muted) return { ok: false, reason: "Posting is paused on your account for now. You can still read." };
  if (c.kind === "dm") return opts.blocked ? { ok: false, reason: "You can't message this member." } : { ok: true };
  if (c.staffOnlyPosting && !mayModerate(actor)) return { ok: false, reason: "Only the team posts here. You can react to notices." };
  // Members post in spaces they belong to: the open spaces, and groups they joined.
  if (c.kind === "group" && !c.participant && !mayModerate(actor)) return { ok: false, reason: "Join this group to post." };
  if (c.slowModeSeconds && !mayModerate(actor) && opts.lastPostAt) {
    const wait = Math.ceil((opts.lastPostAt.getTime() + c.slowModeSeconds * 1000 - opts.now.getTime()) / 1000);
    if (wait > 0) return { ok: false, reason: `Slow mode is on. You can post again in ${wait} second${wait === 1 ? "" : "s"}.` };
  }
  return { ok: true };
}

/** Starting a DM: both are members, neither blocks the other, and the target
 * is either findable (a members-visible profile) or staff / a teacher. */
export function mayStartDm(actor: Actor | null, target: { userId: string; member: boolean; findable: boolean; blocked: boolean }) {
  if (!actor?.userId || actor.sanctions.banned || !target.member || target.userId === actor.userId) return false;
  if (target.blocked) return false;
  return target.findable || mayModerate(actor);
}

/** Pins: staff anywhere; either member in their own DM. */
export const mayPin = (actor: Actor | null, c: ConversationFacts) => Boolean(actor && mayRead(actor, c) && (mayModerate(actor) || c.kind === "dm"));

/** Editing or deleting: the author only, and never after a moderator removed it. */
export const mayEditMessage = (actor: Actor | null, m: { senderPrincipalId: string; removedAt: Date | null; deletedAt: Date | null }) =>
  Boolean(actor && !actor.sanctions.banned && m.senderPrincipalId === actor.principalId && !m.removedAt && !m.deletedAt);

/** A cohort group's creator may set slow mode; otherwise staff only. */
export const mayConfigure = (actor: Actor | null) => mayModerate(actor);

export const SLOW_MODE_CHOICES = [0, 10, 30, 60, 300] as const;
