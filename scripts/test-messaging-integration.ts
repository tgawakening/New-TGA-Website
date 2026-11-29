import "./assert-local-db"; // must stay first: refuses non-local DATABASE_URL before prisma loads
import assert from "node:assert/strict";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { after, before, mock, test } from "node:test";
import { prisma } from "../lib/prisma";

/**
 * Messaging Phase 1 integration tests against a real, throwaway local MySQL.
 * Every messaging table, sequence, outbox and idempotency key is real; only the
 * edges that need cookies, the paid roster, Zoom host assignment or object
 * storage are replaced with controllable fakes.
 *
 *   DATABASE_URL="mysql://root@127.0.0.1:3306/messaging_test" npm run test:messaging-integration
 */
const db = new URL(process.env.DATABASE_URL || "mysql://invalid");
assert.match(db.pathname, /_test$/, "Use a throwaway database whose name ends in _test.");

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
const base = "http://localhost:3100";
const run = `msg-${randomUUID().slice(0, 8)}`;
const C1 = `${run}-C1`;
const C2 = `${run}-C2`;
const ADMIN_EMAIL = `${run}-owner@example.test`;

type TestUser = { id: string; email: string; fullName: string; role: "STUDENT" | "SIRAH_REVIEWER"; status: "ACTIVE" };
const users: Record<string, TestUser> = {};
let who: string | null = null; // key into users, or "admin"
const roster = new Map<string, string[]>(); // cohort -> student user ids
const hosts = new Map<string, string[]>(); // teacher email -> assigned cohorts
let rosterFails = false;
let taskAvailable = true;
let taskId = "";
const objects = new Map<string, { size: number; contentType: string }>();
const signedUploads: { key: string; contentType: string; size: number }[] = [];

function cohortStudentsFake(cohort: string) {
  if (rosterFails) throw new Error("roster unavailable");
  return (roster.get(cohort) ?? []).map(id => ({ id, email: users[keyOf(id)].email, fullName: users[keyOf(id)].fullName, timeZone: null }));
}
const keyOf = (id: string) => Object.keys(users).find(key => users[key].id === id)!;

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => (who && who !== "admin" ? users[who] : null) } });
mock.module(file("../lib/auth/admin-session.ts"), { namedExports: { getCurrentAdmin: async () => (who === "admin" ? { email: ADMIN_EMAIL } : null) } });
mock.module(file("../lib/lms/cohort-students.ts"), { namedExports: { cohortStudents: async (cohort: string) => cohortStudentsFake(cohort) } });
mock.module(file("../lib/lms/student-progress.ts"), { namedExports: {
  teacherProgressCohorts: async (identity: { email: string } | null) => [...(identity ? hosts.get(identity.email) ?? [] : [])].sort(),
  cohortProgress: async (cohort: string) => ({ students: cohortStudentsFake(cohort), tasks: [{ id: taskId, available: taskAvailable }] }),
} });

before(async () => {
  // In-memory object store. The type/size rule and key shape mirror
  // lib/sirah/spaces.ts for the PDF/document case the messaging flow uses.
  const safeFilename = (name: string) => name.normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(-100) || "file";
  mock.module(file("../lib/sirah/spaces.ts"), { namedExports: {
    DOCUMENT_URL_SECONDS: 600,
    uploadProblem: (_kind: string, contentType: string, size: number) => contentType !== "application/pdf" ? "Upload a PDF." : !Number.isFinite(size) || size <= 0 ? "That file is empty." : null,
    safeFilename,
    newObjectKey: (name: string) => `sirah/classroom/${randomUUID()}/${safeFilename(name)}`,
    spacesConfigured: () => true,
    presignSizedUpload: async (key: string, contentType: string, size: number) => { signedUploads.push({ key, contentType, size }); return `https://spaces.test/put/${key}`; },
    headObject: async (key: string) => objects.get(key) ?? null,
    copyPrivateObject: async (source: string, target: string) => { const object = objects.get(source); if (!object) throw new Error("missing"); objects.set(target, { ...object }); },
    deleteObject: async (key: string) => { objects.delete(key); },
    presignDownload: async ({ key }: { key: string }) => `https://spaces.test/get/${key}`,
  } });
  process.env.NEXT_PUBLIC_APP_URL = base;

  const make = async (key: string, role: TestUser["role"] = "STUDENT") => {
    const email = `${run}-${key}@example.test`;
    const user = await prisma.user.create({ data: { email, fullName: `Test ${key}`, phoneCountryCode: "+44", phoneNumber: "7000000000", passwordHash: "x", role }, select: { id: true, email: true, fullName: true, role: true, status: true } });
    users[key] = user as TestUser;
  };
  for (const key of ["s1", "s2", "s3", "sx", "t1", "t2"]) await make(key);
  await make("manager", "SIRAH_REVIEWER");
  roster.set(C1, [users.s1.id, users.s2.id, users.s3.id]);
  roster.set(C2, [users.sx.id]);
  hosts.set(users.t1.email, [C1]);
  hosts.set(users.t2.email, [C2]);
  taskId = (await prisma.lmsTask.create({ data: { title: `${run} task`, body: "Reflect on the lesson.", publishedAt: new Date() } })).id;
  await prisma.lmsTaskSubmission.create({ data: { taskId, studentId: users.s1.id, answer: "Done" } });
});

after(async () => {
  await prisma.$disconnect();
});

// Route handlers are imported after the module mocks are registered.
const routes = async () => ({
  list: (await import("../app/api/v1/conversations/route")).GET,
  direct: (await import("../app/api/v1/conversations/direct/route")).POST,
  messages: await import("../app/api/v1/conversations/[id]/messages/route"),
  read: (await import("../app/api/v1/conversations/[id]/read/route")).POST,
  message: await import("../app/api/v1/messages/[id]/route"),
  upload: (await import("../app/api/v1/attachments/uploads/route")).POST,
  complete: (await import("../app/api/v1/attachments/[id]/complete/route")).POST,
  download: (await import("../app/api/v1/attachments/[id]/route")).GET,
  broadcast: (await import("../app/api/v1/message-broadcasts/route")).POST,
});
function req(pathname: string, body?: unknown, options: { method?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.origin !== null) headers.origin = options.origin ?? base;
  const method = options.method ?? (body === undefined ? "GET" : "POST");
  return new Request(base + pathname, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function as<T>(key: string, fn: () => Promise<T>) { const previous = who; who = key; try { return await fn(); } finally { who = previous; } }
async function json(response: Response) { return { status: response.status, body: await response.json() as Record<string, unknown> & { items?: Record<string, unknown>[] } }; }

const ids: Record<string, string> = {};
const send = async (key: string, conversation: string, clientMessageId: string, body: string, attachmentIds?: string[]) => {
  const r = await routes();
  return as(key, async () => json(await r.messages.POST(req(`/api/v1/conversations/${conversation}/messages`, { clientMessageId, body, ...(attachmentIds ? { attachmentIds } : {}) }), params(conversation))));
};
const actorFor = async (key: string) => { const { messagingActor } = await import("../lib/messaging/access"); return as(key, async () => (await messagingActor())!); };

test("direct conversations are created once, only by a participant, and listed only to authorized members", async () => {
  const r = await routes();
  const create = (key: string, body: unknown, origin?: string | null) => as(key, async () => json(await r.direct(req("/api/v1/conversations/direct", body, { origin }))));

  const first = await create("t1", { cohort: C1, studentId: users.s1.id, staffUserId: users.t1.id });
  assert.equal(first.status, 200);
  ids.a = first.body.id as string;
  const again = await create("s1", { cohort: C1, studentId: users.s1.id, staffUserId: users.t1.id });
  assert.equal(again.body.id, ids.a, "the student opening the same pair gets the same thread");
  assert.equal(await prisma.conversationParticipant.count({ where: { conversationId: ids.a } }), 2);

  assert.equal((await create("t2", { cohort: C1, studentId: users.s1.id, staffUserId: users.t2.id })).status, 404, "teacher not assigned to the cohort");
  assert.equal((await create("sx", { cohort: C1, studentId: users.s1.id, staffUserId: users.t1.id })).status, 404, "caller must be a participant");
  assert.equal((await create("t1", { cohort: C1, studentId: users.sx.id, staffUserId: users.t1.id })).status, 404, "student outside the cohort");
  assert.equal((await create("t1", { cohort: C1, studentId: users.s1.id, staffUserId: users.t1.id }, null)).status, 403, "cookie writes need a same-origin request");
  assert.equal((await create("t1", { cohort: C1, studentId: users.s1.id, staffUserId: users.t1.id }, "https://evil.test")).status, 403);
  assert.equal((await create("t1", { cohort: C1, studentId: users.s1.id })).status, 400, "strict body schema");

  const adminThread = await create("admin", { cohort: C1, studentId: users.s2.id, staffUserId: null });
  assert.equal(adminThread.status, 200);
  ids.b = adminThread.body.id as string;
  const manager = await create("manager", { cohort: C1, studentId: users.s3.id, staffUserId: users.manager.id });
  assert.equal(manager.status, 200, "a manager may message any cohort student");

  const listed = async (key: string) => (await as(key, async () => json(await r.list(req("/api/v1/conversations"))))).body;
  assert.deepEqual((await listed("s1")).items!.map(item => item.id), [ids.a]);
  assert.deepEqual((await listed("t1")).items!.map(item => item.id), [ids.a]);
  assert.deepEqual((await listed("s2")).items!.map(item => item.id), [ids.b]);
  assert.deepEqual((await listed("sx")).items, []);
  assert.deepEqual((await listed("t2")).items, []);
  assert.equal((await as("nobody", async () => r.list(req("/api/v1/conversations")))).status, 401);

  // Authority is rechecked on every access, not frozen at creation time.
  hosts.set(users.t1.email, []);
  assert.deepEqual((await listed("t1")).items, []);
  assert.equal((await as("t1", async () => r.messages.GET(req(`/api/v1/conversations/${ids.a}/messages`), params(ids.a)))).status, 404);
  hosts.set(users.t1.email, [C1]);
  roster.set(C1, [users.s2.id, users.s3.id]);
  assert.deepEqual((await listed("s1")).items, [], "a student who lost cohort access loses the thread");
  roster.set(C1, [users.s1.id, users.s2.id, users.s3.id]);
});

test("send is idempotent per client key, rejects key reuse, and assigns gap-free ordered sequences", async () => {
  const first = await send("t1", ids.a, "t1-hello", "Assalamu alaykum");
  assert.equal(first.status, 200);
  assert.equal(first.body.sequence, "1");
  const retry = await send("t1", ids.a, "t1-hello", "  Assalamu alaykum  ");
  assert.deepEqual(retry.body, first.body, "a retried send returns the original message");
  assert.equal(await prisma.message.count({ where: { conversationId: ids.a } }), 1);
  assert.equal(await prisma.messageDelivery.count({ where: { messageId: first.body.id as string } }), 1, "one outbox row per message");
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: ids.a } })).lastSequence, BigInt(1));

  assert.equal((await send("t1", ids.a, "t1-hello", "Different text")).status, 409);
  assert.equal((await send("t1", ids.b, "t1-hello", "Assalamu alaykum")).status, 404, "t1 is not in the admin thread");
  assert.equal((await send("sx", ids.a, "sx-1", "Hi")).status, 404);
  assert.equal((await send("t1", ids.a, "t1-empty", "   ")).status, 400);

  // Concurrent sends from both sides receive distinct consecutive sequences.
  const burst = await Promise.all([1, 2, 3, 4, 5].map(n => send(n % 2 ? "s1" : "t1", ids.a, `burst-${n}`, `Message ${n}`)));
  assert.ok(burst.every(result => result.status === 200));
  assert.deepEqual(burst.map(result => Number(result.body.sequence)).sort((x, y) => x - y), [2, 3, 4, 5, 6]);

  // Two in-flight copies of one send produce a single message.
  const [x, y] = await Promise.all([send("s1", ids.a, "s1-race", "Same send"), send("s1", ids.a, "s1-race", "Same send")]);
  assert.equal(x.status, 200); assert.equal(y.status, 200);
  assert.equal(x.body.id, y.body.id);
  assert.equal(await prisma.message.count({ where: { conversationId: ids.a } }), 7);
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: ids.a } })).lastSequence, BigInt(7));
});

test("incremental reads page by sequence and hide deleted bodies", async () => {
  const r = await routes();
  const get = (key: string, query = "") => as(key, async () => json(await r.messages.GET(req(`/api/v1/conversations/${ids.a}/messages${query}`), params(ids.a))));
  const sequences = (result: Awaited<ReturnType<typeof get>>) => result.body.items!.map(item => Number(item.sequence));

  const latest = await get("t1");
  assert.deepEqual(sequences(latest), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(latest.body.hasMore, false);
  assert.deepEqual(sequences(await get("s1", "?after=5")), [6, 7], "polling fetches only newer messages");
  assert.deepEqual(sequences(await get("s1", "?after=7")), []);
  const firstPage = await get("s1", "?after=0&limit=2");
  assert.deepEqual(sequences(firstPage), [1, 2]); assert.equal(firstPage.body.hasMore, true);
  const older = await get("s1", "?before=6&limit=3");
  assert.deepEqual(sequences(older), [3, 4, 5]); assert.equal(older.body.hasMore, true);
  assert.equal((await get("s1", "?before=3&after=1")).status, 400);
  assert.equal((await get("s1", "?after=-1")).status, 400);
  assert.equal((await get("s1", "?limit=101")).status, 400);
  assert.equal((await get("sx", "?after=0")).status, 404);

  const target = latest.body.items![1];
  const sender = target.senderPrincipalId === (await actorFor("s1")).principalId ? "s1" : "t1";
  const remove = (key: string) => as(key, async () => r.message.DELETE(req(`/api/v1/messages/${target.id}`, undefined, { method: "DELETE" }), params(target.id as string)));
  assert.equal((await remove(sender === "s1" ? "t1" : "s1")).status, 404, "only the sender may delete");
  assert.equal((await remove(sender)).status, 200);
  assert.equal((await remove(sender)).status, 409);
  const view = (await get("t1", "?after=1&limit=1")).body.items![0];
  assert.equal(view.body, null); assert.ok(view.deletedAt);
});

test("read state only advances, stays within existing messages, and drives unread counts", async () => {
  const r = await routes();
  const mark = (key: string, sequence: string) => as(key, async () => r.read(req(`/api/v1/conversations/${ids.a}/read`, { sequence }), params(ids.a)));
  const unread = async (key: string) => (await as(key, async () => json(await r.list(req("/api/v1/conversations"))))).body.items![0];
  const position = async (key: string) => (await prisma.conversationParticipant.findFirstOrThrow({ where: { conversationId: ids.a, principalId: (await actorFor(key)).principalId } })).lastReadSequence;

  const before = await unread("t1");
  assert.ok(Number(before.unread) > 0);
  assert.equal((await mark("t1", "4")).status, 200);
  assert.equal(await position("t1"), BigInt(4));
  assert.equal((await mark("t1", "2")).status, 200);
  assert.equal(await position("t1"), BigInt(4), "a stale client cannot move the marker backwards");
  assert.equal((await mark("t1", "8")).status, 400, "cannot mark beyond the last message");
  assert.equal((await mark("t1", "01")).status, 400);
  assert.equal((await mark("sx", "1")).status, 404);
  assert.equal((await mark("t1", "7")).status, 200);
  const after = await unread("t1");
  assert.equal(after.unread, 0); assert.equal(after.lastReadSequence, "7");
  assert.equal(await position("s1"), BigInt(0), "the other participant's marker is untouched");
  assert.equal((await mark("t1", "1")).status, 200);
  assert.equal(await position("t1"), BigInt(7));
  assert.equal((await as("t1", async () => r.read(req(`/api/v1/conversations/${ids.a}/read`, { sequence: "7" }, { origin: null }), params(ids.a)))).status, 403);
});

test("attachments: signed size/type, verified and sealed before use, downloadable only by authorized members", async () => {
  const r = await routes();
  const upload = (key: string, body: Record<string, unknown>) => as(key, async () => json(await r.upload(req("/api/v1/attachments/uploads", { conversationId: ids.a, filename: "notes.pdf", contentType: "application/pdf", size: 1024, ...body }))));
  const complete = (key: string, id: string) => as(key, async () => json(await r.complete(req(`/api/v1/attachments/${id}/complete`, {}), params(id))));
  const download = (key: string, id: string) => as(key, async () => r.download(req(`/api/v1/attachments/${id}`), params(id)));

  assert.equal((await upload("sx", {})).status, 404, "outsiders cannot upload into a thread");
  assert.equal((await upload("s1", { contentType: "application/x-msdownload" })).status, 400);
  assert.equal((await upload("s1", { size: 20 * 1024 * 1024 + 1 })).status, 400, "20 MB messaging limit");
  assert.equal((await upload("s1", { size: 0 })).status, 400);

  const created = await upload("s1", { filename: "My notes (week 1).PDF" });
  assert.equal(created.status, 201);
  const id = created.body.id as string;
  const row = await prisma.messageAttachment.findUniqueOrThrow({ where: { id } });
  assert.equal(row.state, "UPLOADING");
  assert.deepEqual(signedUploads.at(-1), { key: row.storageKey, contentType: "application/pdf", size: 1024 }, "the PUT URL is signed for the declared length and type");

  assert.equal((await complete("s1", id)).status, 400, "nothing uploaded yet");
  assert.equal((await prisma.messageAttachment.findUniqueOrThrow({ where: { id } })).state, "UPLOADING", "a failed verify can be retried");
  objects.set(row.storageKey, { size: 2048, contentType: "application/pdf" });
  assert.equal((await complete("s1", id)).status, 400, "size mismatch");
  objects.set(row.storageKey, { size: 1024, contentType: "text/html" });
  assert.equal((await complete("s1", id)).status, 400, "type mismatch");
  objects.set(row.storageKey, { size: 1024, contentType: "application/pdf" });
  assert.equal((await complete("t1", id)).status, 404, "only the uploader completes");

  const done = await complete("s1", id);
  assert.equal(done.status, 200);
  const ready = await prisma.messageAttachment.findUniqueOrThrow({ where: { id } });
  assert.equal(ready.state, "READY");
  assert.notEqual(ready.storageKey, row.storageKey, "the verified file is sealed under a key that never had an upload URL");
  assert.ok(objects.has(ready.storageKey)); assert.ok(!objects.has(row.storageKey));
  assert.equal((await complete("s1", id)).status, 404);
  assert.equal((await download("s1", id)).status, 404, "unattached uploads are not downloadable");

  const sent = await send("s1", ids.a, "s1-with-file", "Here are my notes", [id]);
  assert.equal(sent.status, 200);
  assert.equal((await prisma.messageAttachment.findUniqueOrThrow({ where: { id } })).state, "ATTACHED");
  assert.equal((await send("s1", ids.a, "s1-reuse-file", "Again", [id])).status, 400, "an attachment belongs to one message");
  assert.equal(await prisma.message.count({ where: { clientMessageId: "s1-reuse-file" } }), 0, "the failed send rolled back");

  for (const key of ["s1", "t1"]) {
    const response = await download(key, id);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), `https://spaces.test/get/${ready.storageKey}`);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  for (const key of ["sx", "t2", "s2", "nobody"]) assert.notEqual((await download(key, id)).status, 303, `${key} cannot download`);

  const other = await upload("t1", {});
  await prisma.messageAttachment.update({ where: { id: other.body.id as string }, data: { expiresAt: new Date(Date.now() - 1000) } });
  objects.set((await prisma.messageAttachment.findUniqueOrThrow({ where: { id: other.body.id as string } })).storageKey, { size: 1024, contentType: "application/pdf" });
  assert.equal((await complete("t1", other.body.id as string)).status, 404, "expired uploads cannot be completed");

  assert.equal((await as("s1", async () => r.message.DELETE(req(`/api/v1/messages/${sent.body.id}`, undefined, { method: "DELETE" }), params(sent.body.id as string)))).status, 200);
  assert.equal((await download("t1", id)).status, 404, "a deleted message's files are no longer served");
});

test("delivery outbox: one notification per message, lease-safe, retried after errors, cancelled when access ends", async () => {
  const { dispatchMessageDeliveries } = await import("../lib/messaging/delivery");
  const t0 = new Date(Date.now() + 60_000);
  await dispatchMessageDeliveries(t0, 500); // drain everything created by earlier tests

  const pending = await prisma.messageDelivery.findMany({ where: { message: { conversationId: ids.a } }, include: { message: true, recipient: true } });
  assert.ok(pending.length >= 8);
  for (const row of pending) {
    if (row.message.deletedAt) { assert.equal(row.state, "CANCELLED"); continue; }
    assert.equal(row.state, "DONE");
    assert.ok(row.notificationId);
    const notification = await prisma.lmsNotification.findUniqueOrThrow({ where: { id: row.notificationId } });
    assert.equal(notification.userId, row.recipient.userId); assert.equal(notification.type, "MESSAGE"); assert.equal(notification.emailState, "PENDING");
    assert.equal(notification.link, notification.userId === users.s1.id ? "/seerah/classroom/messages" : "/seerah/classroom/teaching/messages");
  }
  const notifications = () => prisma.lmsNotification.count({ where: { type: "MESSAGE", userId: { in: Object.values(users).map(user => user.id) } } });
  const count = await notifications();
  assert.equal((await dispatchMessageDeliveries(t0, 500)).delivered, 0, "completed rows are not reprocessed");

  // A delivery re-queued after its notification already exists reuses it.
  const redo = pending.find(row => row.state === "DONE")!;
  await prisma.messageDelivery.update({ where: { id: redo.id }, data: { state: "RETRY", notificationId: null, completedAt: null, attempts: 1 } });
  assert.equal((await dispatchMessageDeliveries(t0, 500)).delivered, 1);
  assert.equal(await notifications(), count, "the dedupe key prevents a second bell notification");
  assert.equal((await prisma.messageDelivery.findUniqueOrThrow({ where: { id: redo.id } })).notificationId, redo.notificationId);

  // Two workers racing over the same row deliver it once.
  const raced = await send("t1", ids.a, "t1-race-delivery", "Racing workers");
  const results = await Promise.all([dispatchMessageDeliveries(t0, 500), dispatchMessageDeliveries(t0, 500)]);
  assert.equal(results[0].delivered + results[1].delivered, 1);
  assert.equal(await prisma.lmsNotification.count({ where: { dedupeKey: { startsWith: `MESSAGE:${raced.body.id}:` } } }), 1);
  const racedRow = await prisma.messageDelivery.findFirstOrThrow({ where: { messageId: raced.body.id as string } });
  assert.equal(racedRow.attempts, 1);

  // A transient failure is retried after back-off, not immediately.
  const flaky = await send("t1", ids.a, "t1-flaky", "Retry me");
  rosterFails = true;
  await dispatchMessageDeliveries(t0, 500);
  rosterFails = false;
  let row = await prisma.messageDelivery.findFirstOrThrow({ where: { messageId: flaky.body.id as string } });
  assert.equal(row.state, "RETRY"); assert.equal(row.attempts, 1); assert.equal(row.notificationId, null);
  assert.ok(row.lockedUntil && row.lockedUntil > t0);
  await dispatchMessageDeliveries(new Date(t0.getTime() + 60_000), 500);
  assert.equal((await prisma.messageDelivery.findUniqueOrThrow({ where: { id: row.id } })).state, "RETRY", "still backing off");
  await dispatchMessageDeliveries(new Date(t0.getTime() + 6 * 60_000), 500);
  row = await prisma.messageDelivery.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(row.state, "DONE"); assert.equal(row.attempts, 2); assert.ok(row.notificationId); assert.equal(row.lastError, null);

  // The final failed attempt gives up instead of looping forever.
  const doomed = await send("t1", ids.a, "t1-doomed", "Give up");
  const doomedRow = await prisma.messageDelivery.findFirstOrThrow({ where: { messageId: doomed.body.id as string } });
  await prisma.messageDelivery.update({ where: { id: doomedRow.id }, data: { attempts: 4 } });
  rosterFails = true;
  await dispatchMessageDeliveries(t0, 500);
  rosterFails = false;
  assert.equal((await prisma.messageDelivery.findUniqueOrThrow({ where: { id: doomedRow.id } })).state, "GAVE_UP");
  await dispatchMessageDeliveries(new Date(t0.getTime() + 60 * 60_000), 500);
  assert.equal((await prisma.messageDelivery.findUniqueOrThrow({ where: { id: doomedRow.id } })).state, "GAVE_UP");

  // A worker that crashed holding the last attempt's lease is swept.
  const crashed = await send("t1", ids.a, "t1-crashed", "Crashed worker");
  const crashedRow = await prisma.messageDelivery.findFirstOrThrow({ where: { messageId: crashed.body.id as string } });
  await prisma.messageDelivery.update({ where: { id: crashedRow.id }, data: { state: "SENDING", attempts: 5, lockedUntil: new Date(t0.getTime() - 1000) } });
  await dispatchMessageDeliveries(t0, 500);
  assert.equal((await prisma.messageDelivery.findUniqueOrThrow({ where: { id: crashedRow.id } })).state, "GAVE_UP");

  // A recipient who lost access by delivery time is not notified.
  const late = await send("t1", ids.a, "t1-late", "After removal");
  roster.set(C1, [users.s2.id, users.s3.id]);
  await dispatchMessageDeliveries(t0, 500);
  roster.set(C1, [users.s1.id, users.s2.id, users.s3.id]);
  const lateRow = await prisma.messageDelivery.findFirstOrThrow({ where: { messageId: late.body.id as string } });
  assert.equal(lateRow.state, "CANCELLED"); assert.equal(lateRow.notificationId, null);

  // The super-admin has no user row; its bell reads read positions directly.
  const toAdmin = await send("s2", ids.b, "s2-to-admin", "Question for the office");
  await dispatchMessageDeliveries(t0, 500);
  const adminRow = await prisma.messageDelivery.findFirstOrThrow({ where: { messageId: toAdmin.body.id as string } });
  assert.equal(adminRow.state, "DONE"); assert.equal(adminRow.notificationId, null);
});

test("broadcasts: reminders reach only non-submitters, appreciation only submitters, retries are idempotent", async () => {
  const r = await routes();
  const broadcast = (key: string, body: Record<string, unknown>) => as(key, async () => json(await r.broadcast(req("/api/v1/message-broadcasts", { kind: "REMINDER", cohort: C1, taskId, studentIds: [users.s1.id, users.s2.id, users.s3.id], body: "Please submit this week's reflection.", ...body, requestKey: `${run}-${body.requestKey ?? "r1"}` }))));
  const broadcastMessages = (broadcastId: string) => prisma.message.findMany({ where: { broadcastId }, include: { conversation: { include: { participants: { include: { principal: true } } } } } });
  const recipients = async (broadcastId: string) => (await broadcastMessages(broadcastId)).map(message => message.conversation.participants.find(p => p.role === "STUDENT")!.principal.userId).sort();

  const reminder = await broadcast("t1", {});
  assert.equal(reminder.status, 201);
  assert.equal(reminder.body.sent, 2); assert.equal(reminder.body.skipped, 1);
  const reminderId = reminder.body.id as string;
  assert.deepEqual(await recipients(reminderId), [users.s2.id, users.s3.id].sort(), "the submitter is skipped");
  for (const message of await broadcastMessages(reminderId)) {
    assert.equal(message.body, "Please submit this week's reflection.");
    assert.ok(message.conversation.participants.some(p => p.principal.userId === users.t1.id), "sent from the teacher's own thread");
    assert.equal(await prisma.messageDelivery.count({ where: { messageId: message.id } }), 1);
  }

  const retry = await broadcast("t1", {});
  assert.deepEqual(retry.body, reminder.body, "a retried request returns the same result");
  assert.equal((await broadcastMessages(reminderId)).length, 2, "no duplicate messages on retry");
  assert.equal((await broadcast("t1", { body: "Something else" })).status, 409, "a request key cannot be reused for another payload");
  assert.equal((await broadcast("t1", { studentIds: [users.s2.id] })).status, 409);

  const appreciation = await broadcast("t1", { requestKey: "r2", kind: "APPRECIATION", body: "JazakAllahu khayran for submitting!" });
  assert.equal(appreciation.status, 201);
  assert.equal(appreciation.body.sent, 1); assert.equal(appreciation.body.skipped, 2);
  assert.deepEqual(await recipients(appreciation.body.id as string), [users.s1.id]);

  const fromAdmin = await broadcast("admin", { requestKey: "r3" });
  assert.equal(fromAdmin.status, 201); assert.equal(fromAdmin.body.sent, 2);
  assert.ok((await broadcastMessages(fromAdmin.body.id as string)).every(message => message.conversation.participants.some(p => p.principal.principalKey === "system:super-admin")));

  assert.equal((await broadcast("t2", { requestKey: "r4" })).status, 404, "teacher not assigned to the cohort");
  assert.equal((await broadcast("s1", { requestKey: "r5" })).status, 403, "students cannot broadcast");
  assert.equal((await broadcast("t1", { requestKey: "r6", studentIds: [users.s2.id, users.sx.id] })).status, 409, "every recipient must be in the cohort");
  assert.equal((await broadcast("t1", { requestKey: "r7", studentIds: [users.s2.id, users.s2.id] })).status, 400);
  assert.equal((await broadcast("t1", { requestKey: "r8", kind: "SHOUT" })).status, 400);
  assert.equal((await broadcast("t1", { requestKey: "r9", body: "   " })).status, 400);
  taskAvailable = false;
  assert.equal((await broadcast("t1", { requestKey: "r10" })).status, 404, "the task must be available to the cohort");
  taskAvailable = true;
  assert.equal(await prisma.messageBroadcast.count({ where: { cohortId: C1 } }), 3, "rejected requests leave no broadcast rows");
});
