/** The Majlis (Phase 5): membership, spaces, DMs, blocks and mutes, edits,
 * reactions, reports and moderation. The real lib/majlis modules run against
 * the in-memory Prisma fake; only the existing access rules they compose
 * (session, workspace role, teacher cohorts, paid + active enrolment) are
 * replaced by controllable doubles. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { defaults, installFakePrisma, table, tables } from "./fixtures/fake-prisma";
installFakePrisma();

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;

type Person = { id: string; email: string; fullName: string; role: string; status: string };
const people: Record<string, Person> = {
  amina: { id: "amina", email: "amina@example.test", fullName: "Amina Yusuf", role: "STUDENT", status: "ACTIVE" },
  bilal: { id: "bilal", email: "bilal@example.test", fullName: "Bilal Haddad", role: "STUDENT", status: "ACTIVE" },
  cara: { id: "cara", email: "cara@example.test", fullName: "Cara Khan", role: "STUDENT", status: "ACTIVE" },
  kareem: { id: "kareem", email: "kareem@example.test", fullName: "Ustadh Kareem", role: "STUDENT", status: "ACTIVE" },
  lead: { id: "lead", email: "lead@example.test", fullName: "Sumayyah Lead", role: "SIRAH_VIEWER", status: "ACTIVE" },
  outsider: { id: "outsider", email: "out@example.test", fullName: "Not Enrolled", role: "STUDENT", status: "ACTIVE" },
};
/** Paid + active enrolment, by cohort. */
const cohortOf: Record<string, string | null> = { amina: "A", bilal: "A", cara: "B", kareem: null, lead: null, outsider: null };
const teaches: Record<string, string[]> = { "kareem@example.test": ["A"] };
let identity: Person | null = null;

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => identity } });
mock.module(file("../lib/auth/admin-session.ts"), { namedExports: { getCurrentAdmin: async () => null } });
mock.module(file("../lib/auth/sirah-workspace.ts"), {
  namedExports: {
    getSirahWorkspaceAccess: async () => {
      const role = identity?.role === "SIRAH_VIEWER" ? "COMMUNITY_LEAD" : identity?.role === "SIRAH_REVIEWER" ? "MANAGER" : null;
      return role && identity ? { role, superAdmin: false, actor: { role, id: identity.id, email: identity.email, userId: identity.id, label: identity.email } } : null;
    },
  },
});
mock.module(file("../lib/lms/student-progress.ts"), { namedExports: { teacherProgressCohorts: async (who: { email: string } | null) => (who ? (teaches[who.email] ?? []) : []) } });
mock.module(file("../lib/lms/access.ts"), {
  namedExports: { sirahStudentCohortAccess: async (userId: string) => ({ allowed: Boolean(cohortOf[userId]), cohortId: cohortOf[userId] ?? null }) },
});
mock.module(file("../services/sirah-classroom-email.service.ts"), {
  namedExports: { listEnrolledStudents: async () => Object.values(people).filter((p) => cohortOf[p.id]).map((p) => ({ id: p.id, email: p.email, fullName: p.fullName })) },
});
mock.module(file("../lib/files/preview-pipeline.ts"), { namedExports: { enqueueTargetPreview: async () => true } });

let access: typeof import("../lib/majlis/access");
let conversations: typeof import("../lib/majlis/conversations");
let messages: typeof import("../lib/majlis/messages");
let profiles: typeof import("../lib/majlis/profiles");
let moderation: typeof import("../lib/majlis/moderation");
before(async () => {
  access = await import("../lib/majlis/access");
  conversations = await import("../lib/majlis/conversations");
  messages = await import("../lib/majlis/messages");
  profiles = await import("../lib/majlis/profiles");
  moderation = await import("../lib/majlis/moderation");
});

beforeEach(() => {
  tables.clear();
  Object.assign(defaults, {
    conversation: { lastSequence: 0, archivedAt: null, postingPolicy: "MEMBERS", slowModeSeconds: null, contextId: null, contextType: null, description: null, kind: null, title: null, directKey: null },
    conversationParticipant: { lastReadSequence: 0, leftAt: null, mutedUntil: null, joinedAt: new Date() },
    message: { deletedAt: null, removedAt: null, editedAt: null, pinnedAt: null, parentMessageId: null, originalBody: null, broadcastId: null, kind: "TEXT" },
    moderationAction: { liftedAt: null, expiresAt: null, reportId: null, messageId: null, targetPrincipalId: null, reason: null },
    contentReport: { status: "OPEN", resolvedAt: null, resolvedByPrincipalId: null, note: null },
    memberProfile: { visibility: "members", displayName: null, field: null, interests: null, bio: null, website: null, linkedin: null, location: null },
  });
  for (const p of Object.values(people)) table("user").push({ ...p });
  table("zoomHost").push({ id: "host-k", email: "kareem@example.test", active: true });
  identity = null;
});

const as = async (who: keyof typeof people) => {
  identity = people[who];
  const actor = await access.majlisActor();
  assert.ok(actor, `${who} should be a member`);
  return actor;
};
const spaceId = async (kind: "noticeboard" | "salam" | "barakah") => {
  await conversations.ensureDefaultSpaces();
  return (table("conversation").find((c) => c.kind === kind) as { id: string }).id;
};
const rejects = (promise: Promise<unknown>, status: number) => assert.rejects(promise, (error: unknown) => error instanceof access.MajlisError && error.status === status);

test("only enrolled students, teachers and staff are members", async () => {
  identity = people.outsider;
  assert.equal(await access.majlisActor(), null);
  const kareem = await as("kareem");
  assert.equal(kareem.teacher, true);
  assert.deepEqual(kareem.teaches, ["A"]);
  const lead = await as("lead");
  assert.equal(lead.staff, "COMMUNITY_LEAD");
  identity = null;
  assert.equal(await access.majlisActor(), null);
});

test("members post in open spaces; the Noticeboard is staff-only for posting", async () => {
  const amina = await as("amina");
  const salam = await spaceId("salam");
  const notices = await spaceId("noticeboard");
  const id = await messages.sendMessage(amina, { conversationId: salam, body: "Salām everyone, I'm a GP in Leeds." });
  assert.ok(id);
  await rejects(messages.sendMessage(amina, { conversationId: notices, body: "Hello?" }), 403);
  const lead = await as("lead");
  await messages.sendMessage(lead, { conversationId: notices, body: "Week 8 recording is up." });
  // Members can still react to notices.
  const notice = table("message").find((m) => m.conversationId === notices) as { id: string };
  const back = await as("amina");
  await messages.toggleReaction(back, notice.id, "heart");
  const detail = await messages.conversationDetail(back, notices, "Noticeboard");
  assert.equal(detail.canPost, false);
  assert.deepEqual(detail.messages[0].reactions, [{ key: "heart", count: 1, mine: true }]);
});

test("a cohort group is visible to that cohort, its teachers and staff; members join to post", async () => {
  const lead = await as("lead");
  const group = await conversations.createGroup(lead, { title: "Cohort A circle", description: "", cohortId: "A" });
  const cara = await as("cara");
  assert.equal(await access.authorizeConversation(cara, group), null, "cohort B cannot see cohort A's group");
  const kareem = await as("kareem");
  assert.ok(await access.authorizeConversation(kareem, group), "the cohort's teacher can");
  const bilal = await as("bilal");
  assert.ok(await access.authorizeConversation(bilal, group));
  await rejects(messages.sendMessage(bilal, { conversationId: group, body: "Hi" }), 403);
  await conversations.joinGroup(bilal, group, true);
  assert.ok(await messages.sendMessage(await as("bilal"), { conversationId: group, body: "Hi" }));
  // Only staff create groups.
  await rejects(conversations.createGroup(bilal, { title: "Mine", description: "", cohortId: null }), 403);
});

test("DMs: only members with a visible profile can be cold-messaged, and only the two members can read them", async () => {
  const bilal = await as("bilal");
  await profiles.saveProfile(bilal, { displayName: "", field: "Medicine", interests: [], bio: "", visibility: "private", website: "", linkedin: "", location: "" });
  const amina = await as("amina");
  await rejects(conversations.openDm(amina, "bilal"), 404);
  await profiles.saveProfile(await as("bilal"), { displayName: "", field: "Medicine", interests: [], bio: "", visibility: "members", website: "", linkedin: "", location: "" });
  const dm = await conversations.openDm(await as("amina"), "bilal");
  assert.equal(await conversations.openDm(await as("amina"), "bilal"), dm, "the same DM is reused");
  await messages.sendMessage(await as("amina"), { conversationId: dm, body: "Salām Bilal" });
  assert.equal(await access.authorizeConversation(await as("cara"), dm), null, "a third member cannot read it");
  // Staff moderate reports, but are not participants of a member DM.
  assert.equal(await access.authorizeConversation(await as("lead"), dm), null);
  const lists = await conversations.listConversations(await as("bilal"));
  assert.equal(lists.dms.length, 1);
  assert.equal(lists.dms[0].unread, 1);
  assert.equal(lists.dms[0].title, "Amina Yusuf");
});

test("a block closes a DM both ways and hides each from the other", async () => {
  await profiles.saveProfile(await as("bilal"), { displayName: "", field: "", interests: [], bio: "", visibility: "members", website: "", linkedin: "", location: "" });
  await profiles.saveProfile(await as("amina"), { displayName: "", field: "", interests: [], bio: "", visibility: "members", website: "", linkedin: "", location: "" });
  const dm = await conversations.openDm(await as("amina"), "bilal");
  await profiles.setRestriction(await as("bilal"), "amina", "BLOCK", true);
  await rejects(messages.sendMessage(await as("amina"), { conversationId: dm, body: "Are you there?" }), 403);
  await rejects(messages.sendMessage(await as("bilal"), { conversationId: dm, body: "x" }), 403);
  await rejects(conversations.openDm(await as("amina"), "bilal"), 404);
  const dir = await profiles.directory(await as("amina"), { q: null, field: null, interest: null });
  assert.ok(!dir.members.some((m) => m.userId === "bilal"), "hidden from the directory");
  assert.equal(await profiles.memberCard(await as("amina"), "bilal"), null);
  await profiles.setRestriction(await as("bilal"), "amina", "BLOCK", false);
  assert.ok(await messages.sendMessage(await as("amina"), { conversationId: dm, body: "Thanks!" }));
});

test("a mute hides that member's posts from the muter only", async () => {
  const salam = await spaceId("salam");
  await messages.sendMessage(await as("bilal"), { conversationId: salam, body: "Hello from Bilal" });
  await profiles.setRestriction(await as("amina"), "bilal", "MUTE", true);
  const forAmina = await messages.conversationDetail(await as("amina"), salam, "Salām Corner");
  assert.equal(forAmina.messages.length, 0);
  const forCara = await messages.conversationDetail(await as("cara"), salam, "Salām Corner");
  assert.equal(forCara.messages.length, 1);
});

test("edit and delete: the author only; deleted text stays for moderators", async () => {
  const salam = await spaceId("salam");
  const id = await messages.sendMessage(await as("amina"), { conversationId: salam, body: "First version" });
  await rejects(messages.editMessage(await as("bilal"), id, "Hijacked"), 403);
  await messages.editMessage(await as("amina"), id, "Second version");
  await messages.deleteMessage(await as("amina"), id);
  const row = table("message").find((m) => m.id === id) as { body: string; originalBody: string; deletedAt: Date | null };
  assert.equal(row.body, "Second version", "soft delete keeps the content");
  assert.equal(row.originalBody, "First version");
  assert.ok(row.deletedAt);
  const member = (await messages.conversationDetail(await as("cara"), salam, "Salām")).messages[0];
  assert.equal(member.body, null);
  assert.equal(member.state, "deleted");
  assert.equal(member.moderatorBody, null);
  const staff = (await messages.conversationDetail(await as("lead"), salam, "Salām")).messages[0];
  assert.match(staff.moderatorBody ?? "", /Second version/);
  assert.match(staff.moderatorBody ?? "", /First version/);
});

test("threads: replies hang off a top-level message in the same conversation", async () => {
  const barakah = await spaceId("barakah");
  const parent = await messages.sendMessage(await as("amina"), { conversationId: barakah, body: "Finished the reading!" });
  await messages.sendMessage(await as("bilal"), { conversationId: barakah, body: "Mā shā’ Allāh", parentId: parent });
  const thread = await messages.threadOf(await as("cara"), parent);
  assert.equal(thread.replies.length, 1);
  assert.equal(thread.parent.replyCount, 1);
  const salam = await spaceId("salam");
  await assert.rejects(messages.sendMessage(await as("bilal"), { conversationId: salam, body: "x", parentId: parent }));
});

test("slow mode spaces out a member's posts; staff are exempt", async () => {
  const salam = await spaceId("salam");
  await conversations.setSlowMode(await as("lead"), salam, 60);
  await rejects(conversations.setSlowMode(await as("amina"), salam, 0), 403);
  await messages.sendMessage(await as("amina"), { conversationId: salam, body: "One" });
  await rejects(messages.sendMessage(await as("amina"), { conversationId: salam, body: "Two" }), 403);
  await messages.sendMessage(await as("lead"), { conversationId: salam, body: "Staff one" });
  await messages.sendMessage(await as("lead"), { conversationId: salam, body: "Staff two" });
});

test("report, then moderate: a ban removes the message and closes the Majlis to that member until lifted", async () => {
  const salam = await spaceId("salam");
  const id = await messages.sendMessage(await as("bilal"), { conversationId: salam, body: "Spam link" });
  await rejects(moderation.reportMessage(await as("bilal"), id, { reason: "spam" }), 400);
  await moderation.reportMessage(await as("amina"), id, { reason: "spam", note: "Same link everywhere" });
  await moderation.reportMessage(await as("cara"), id, { reason: "spam" });
  await rejects(moderation.moderationQueue(await as("amina")), 404);
  const lead = await as("lead");
  const queue = await moderation.moderationQueue(lead);
  assert.equal(queue.open.length, 2);
  assert.equal(queue.open[0].message.body, "Spam link");
  await rejects(moderation.moderate(await as("amina"), { reportId: queue.open[0].id, action: "BAN_USER" }), 404);
  await moderation.moderate(await as("lead"), { reportId: queue.open[0].id, action: "BAN_USER", reason: "Repeated spam" });
  const row = table("message").find((m) => m.id === id) as { removedAt: Date | null; body: string };
  assert.ok(row.removedAt);
  assert.equal(row.body, "Spam link", "content kept for moderators");
  assert.equal(table("contentReport").filter((r) => r.status === "OPEN").length, 0, "every open report on the message is closed");
  identity = people.bilal;
  assert.equal((await access.majlisActor())?.sanctions.banned, true);
  assert.equal(await access.requireMember(), null);
  assert.equal(table("moderationAuditLog").length > 0, true, "the decision is in the audit log");
  const principal = (table("messagingPrincipal").find((p) => p.userId === "bilal") as { id: string }).id;
  await moderation.liftSanctions(await as("lead"), principal);
  identity = people.bilal;
  assert.equal((await access.majlisActor())?.sanctions.banned, false);
});

test("a mute stops posting but not reading", async () => {
  const salam = await spaceId("salam");
  const id = await messages.sendMessage(await as("bilal"), { conversationId: salam, body: "Rude remark" });
  await moderation.reportMessage(await as("amina"), id, { reason: "harassment" });
  const report = table("contentReport")[0] as { id: string };
  await moderation.moderate(await as("lead"), { reportId: report.id, action: "MUTE_USER", hours: 24 });
  const bilal = await as("bilal");
  assert.ok(bilal.sanctions.mutedUntil);
  await rejects(messages.sendMessage(bilal, { conversationId: salam, body: "Again" }), 403);
  const detail = await messages.conversationDetail(bilal, salam, "Salām");
  assert.equal(detail.canPost, false);
  assert.equal(detail.messages.length, 1);
});

test("the Phase 1 staff-student conversations are never Majlis conversations", async () => {
  table("conversation").push({ id: "legacy", type: "DIRECT", contextType: "COHORT", contextId: "A", kind: null, archivedAt: null, lastSequence: 0, postingPolicy: "MEMBERS" });
  assert.equal(await access.loadConversation("legacy"), null);
  assert.equal(await access.authorizeConversation(await as("amina"), "legacy"), null);
});

test("a class's Discussion tab resolves to its cohort's Majlis group, never another cohort's", async () => {
  const classGroup = await import("../lib/majlis/class-group");
  const none = await classGroup.classDiscussion(await as("amina"), "A");
  assert.equal(none.state, "none");
  assert.equal(none.state === "none" && none.canStart, false, "students cannot start it");
  const forStaff = await classGroup.classDiscussion(await as("lead"), "A");
  assert.equal(forStaff.state === "none" && forStaff.canStart, true);
  assert.equal(forStaff.state === "none" && forStaff.startHref, "/majlis/new-group?cohort=A");
  const group = await conversations.createGroup(await as("lead"), { title: "Cohort A class discussion", description: "", cohortId: "A" });
  await conversations.joinGroup(await as("bilal"), group, true);
  await messages.sendMessage(await as("bilal"), { conversationId: group, body: "Question about week 7" });
  const open = await classGroup.classDiscussion(await as("amina"), "A");
  assert.equal(open.state, "open");
  assert.equal(open.state === "open" && open.id, group);
  assert.equal(open.state === "open" && open.recent[0].body, "Question about week 7");
  assert.equal(open.state === "open" && open.joined, false);
  // Cohort B's student asking for cohort A's group gets nothing.
  assert.equal((await classGroup.classDiscussion(await as("cara"), "A")).state, "none");
  identity = people.outsider;
  assert.equal((await classGroup.classDiscussion(await access.majlisActor(), "A")).state, "closed");
});

test("the nav unread total follows each member's read marker, skipping muted conversations and members", async () => {
  const salam = await spaceId("salam");
  await messages.conversationDetail(await as("amina"), salam, "Salām"); // opens the space: a read marker at 0
  await messages.sendMessage(await as("bilal"), { conversationId: salam, body: "One" });
  await messages.sendMessage(await as("cara"), { conversationId: salam, body: "Two" });
  assert.equal(await messages.unreadTotal(await as("amina")), 2);
  await profiles.setRestriction(await as("amina"), "cara", "MUTE", true);
  assert.equal(await messages.unreadTotal(await as("amina")), 1, "a muted member's posts are not counted");
  await conversations.muteConversation(await as("amina"), salam, 24);
  assert.equal(await messages.unreadTotal(await as("amina")), 0, "a muted conversation is not counted");
  await conversations.muteConversation(await as("amina"), salam, null);
  const last = Number((table("conversation").find((c) => c.id === salam) as { lastSequence: number }).lastSequence);
  await messages.markRead(await as("amina"), salam, last);
  assert.equal(await messages.unreadTotal(await as("amina")), 0);
});
