/** The Majlis rules (pure) and the preview-sweep bearer check. */
import assert from "node:assert/strict";
import test, { mock } from "node:test";

mock.module("server-only", { namedExports: {} });

import { mayEditMessage, mayModerate, mayPin, mayPost, mayRead, mayStartDm, type Actor, type ConversationFacts } from "../lib/majlis/rules";

const member = (extra: Partial<Actor> = {}): Actor => ({ principalId: "p1", userId: "u1", staff: null, teacher: false, cohortId: "A", teaches: [], sanctions: { banned: false, mutedUntil: null }, ...extra });
const space = (extra: Partial<ConversationFacts> = {}): ConversationFacts => ({ kind: "salam", archived: false, cohortId: null, staffOnlyPosting: false, slowModeSeconds: null, participant: false, ...extra });
const now = new Date("2026-12-06T12:00:00Z");
const post = (actor: Actor | null, c: ConversationFacts, opts: Partial<{ blocked: boolean; lastPostAt: Date | null }> = {}) => mayPost(actor, c, { blocked: false, lastPostAt: null, now, ...opts });

test("reading: open spaces for every member; DMs for their two members; cohort groups for that cohort", () => {
  assert.equal(mayRead(member(), space()), true);
  assert.equal(mayRead(null, space()), false);
  assert.equal(mayRead(member({ sanctions: { banned: true, mutedUntil: null } }), space()), false, "a ban closes the Majlis");
  assert.equal(mayRead(member(), space({ archived: true })), false);
  assert.equal(mayRead(member(), space({ kind: "dm" })), false);
  assert.equal(mayRead(member(), space({ kind: "dm", participant: true })), true);
  assert.equal(mayRead(member(), space({ kind: "group", cohortId: "A" })), true);
  assert.equal(mayRead(member({ cohortId: "B" }), space({ kind: "group", cohortId: "A" })), false);
  assert.equal(mayRead(member({ cohortId: null, teacher: true, teaches: ["A"] }), space({ kind: "group", cohortId: "A" })), true);
  assert.equal(mayRead(member({ cohortId: null, staff: "COMMUNITY_LEAD" }), space({ kind: "group", cohortId: "A" })), true);
});

test("posting: staff-only Noticeboard, join-to-post groups, blocks, mutes and slow mode", () => {
  assert.deepEqual(post(member(), space()), { ok: true });
  assert.equal(post(member(), space({ kind: "noticeboard", staffOnlyPosting: true })).ok, false);
  assert.equal(post(member({ staff: "MANAGER" }), space({ kind: "noticeboard", staffOnlyPosting: true })).ok, true);
  assert.equal(post(member(), space({ kind: "group" })).ok, false, "join first");
  assert.equal(post(member(), space({ kind: "group", participant: true })).ok, true);
  assert.equal(post(member(), space({ kind: "dm", participant: true }), { blocked: true }).ok, false);
  assert.equal(post(member({ sanctions: { banned: false, mutedUntil: new Date(now.getTime() + 60_000) } }), space()).ok, false);
  assert.equal(post(member({ sanctions: { banned: false, mutedUntil: new Date(now.getTime() - 60_000) } }), space()).ok, true, "an expired mute");
  const slow = space({ slowModeSeconds: 30 });
  const r = post(member(), slow, { lastPostAt: new Date(now.getTime() - 10_000) });
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.reason : "", /20 seconds/);
  assert.equal(post(member(), slow, { lastPostAt: new Date(now.getTime() - 31_000) }).ok, true);
  assert.equal(post(member({ staff: "SUPER_ADMIN" }), slow, { lastPostAt: now }).ok, true, "staff are exempt");
});

test("starting a DM: members only, never yourself, never across a block, private profiles not findable", () => {
  const target = { userId: "u2", member: true, findable: true, blocked: false };
  assert.equal(mayStartDm(member(), target), true);
  assert.equal(mayStartDm(member(), { ...target, userId: "u1" }), false);
  assert.equal(mayStartDm(member(), { ...target, member: false }), false);
  assert.equal(mayStartDm(member(), { ...target, blocked: true }), false);
  assert.equal(mayStartDm(member(), { ...target, findable: false }), false);
  assert.equal(mayStartDm(member({ staff: "MANAGER" }), { ...target, findable: false }), true, "staff can reach any member");
  assert.equal(mayStartDm(member({ userId: null }), target), false, "the env Super Admin has no member account");
});

test("moderation, pins and edits", () => {
  assert.equal(mayModerate(member()), false);
  assert.equal(mayModerate(member({ staff: "COMMUNITY_LEAD" })), true);
  assert.equal(mayPin(member(), space()), false);
  assert.equal(mayPin(member(), space({ kind: "dm", participant: true })), true);
  assert.equal(mayPin(member({ staff: "MANAGER" }), space()), true);
  const mine = { senderPrincipalId: "p1", removedAt: null, deletedAt: null };
  assert.equal(mayEditMessage(member(), mine), true);
  assert.equal(mayEditMessage(member(), { ...mine, senderPrincipalId: "p2" }), false);
  assert.equal(mayEditMessage(member(), { ...mine, removedAt: now }), false, "not after a moderator removed it");
});

test("the preview sweep accepts CRON_SECRET or the existing ADMIN_API_TOKEN, nothing else", async () => {
  const { checkCronOrAdminAuth } = await import("../lib/lms/cron-auth");
  const req = (token?: string) => new Request("https://example.test/api/internal/lms/previews/process", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });
  const env = { CRON_SECRET: "cron-value", ADMIN_API_TOKEN: "admin-value" } as unknown as NodeJS.ProcessEnv;
  assert.deepEqual(checkCronOrAdminAuth(req("cron-value"), env), { ok: true });
  assert.deepEqual(checkCronOrAdminAuth(req("admin-value"), env), { ok: true });
  assert.equal(checkCronOrAdminAuth(req("wrong"), env).ok, false);
  assert.equal(checkCronOrAdminAuth(req(), env).ok, false);
  const onlyAdmin = { ADMIN_API_TOKEN: "admin-value" } as unknown as NodeJS.ProcessEnv;
  assert.deepEqual(checkCronOrAdminAuth(req("admin-value"), onlyAdmin), { ok: true });
  const neither = {} as NodeJS.ProcessEnv;
  const none = checkCronOrAdminAuth(req("x"), neither);
  assert.equal(!none.ok && none.status, 503);
});
