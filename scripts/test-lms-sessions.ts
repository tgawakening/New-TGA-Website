/**
 * LMS Phase 2a: session service (create/update/cancel -> Zoom calls), the host
 * overlap guard, field encryption, host registration, and the join/start routes.
 *
 * Mocks only: fetch is stubbed (no Zoom call leaves the process), credentials
 * and keys are fake, and the database is the in-memory fake Prisma.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test, { afterEach, before, beforeEach, describe } from "node:test";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";

installFakePrisma();

const FIELD_KEY = randomBytes(32).toString("base64");
const FAKE_ENV = {
  ZOOM_ACCOUNT_ID: "acct_test",
  ZOOM_CLIENT_ID: "client_test",
  ZOOM_CLIENT_SECRET: "secret_test",
  ZOOM_DEFAULT_HOST_USER_ID: "host@example.test",
  ZOOM_WEBHOOK_SECRET_TOKEN: "whsec_test_token",
  LMS_FIELD_ENCRYPTION_KEY: FIELD_KEY,
  ADMIN_API_TOKEN: "admin-api-test-token",
};
Object.assign(process.env, FAKE_ENV);

let crypto: typeof import("../lib/lms/field-crypto");
let sessions: typeof import("../lib/lms/sessions");
let hosts: typeof import("../lib/lms/hosts");
let access: typeof import("../lib/lms/access");
let token: typeof import("../lib/zoom/token");
let joinRoute: typeof import("../app/api/sirah/lms/sessions/[id]/join/route");
let startRoute: typeof import("../app/api/sirah/lms/sessions/[id]/start/route");
let cohostRoute: typeof import("../app/api/sirah/lms/sessions/[id]/cohost/route");
let teacherJoinRoute: typeof import("../app/api/sirah/lms/sessions/[id]/teacher-join/route");
let SIRAH_BATCH: string;
let SIRAH_SLUG: string;
before(async () => {
  crypto = await import("../lib/lms/field-crypto");
  sessions = await import("../lib/lms/sessions");
  hosts = await import("../lib/lms/hosts");
  access = await import("../lib/lms/access");
  token = await import("../lib/zoom/token");
  joinRoute = await import("../app/api/sirah/lms/sessions/[id]/join/route");
  startRoute = await import("../app/api/sirah/lms/sessions/[id]/start/route");
  cohostRoute = await import("../app/api/sirah/lms/sessions/[id]/cohost/route");
  teacherJoinRoute = await import("../app/api/sirah/lms/sessions/[id]/teacher-join/route");
  ({ SIRAH_BATCH, SIRAH_SLUG } = await import("../lib/sirah/catalog"));
});

// ── Zoom fetch mock ────────────────────────────────────────────────────────

type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let failNext: { method: string; status: number; body?: unknown } | null = null;
let meetingSeq = 0;
let startSeq = 0;
/** What Zoom's GET /meetings/{id} reports as the meeting status. */
let zoomMeetingStatus: "waiting" | "started" = "waiting";
const originalFetch = global.fetch;
const ZOOM_HOST_USER = "zoomuser_abc";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const apiCalls = () => calls.filter((c) => !c.url.startsWith("https://zoom.us/oauth/token"));

function zoomResponder(call: Call): Response {
  if (call.url.startsWith("https://zoom.us/oauth/token"))
    return json({ access_token: "tok_test", token_type: "bearer", expires_in: 3600, scope: "meeting:write:meeting:admin" });
  if (failNext && failNext.method === call.method) {
    const { status, body } = failNext;
    failNext = null;
    return json(body ?? { code: 3001, message: "Zoom said no" }, status);
  }
  const path = call.url.replace("https://api.zoom.us/v2", "");
  if (call.method === "GET" && path.startsWith("/users/"))
    return json({ id: ZOOM_HOST_USER, email: "host@example.test", type: 2, status: "active" });
  if (call.method === "POST" && path === `/users/${ZOOM_HOST_USER}/meetings`) {
    meetingSeq += 1;
    const id = 900_000_000 + meetingSeq;
    return json(
      {
        id,
        uuid: `uuid${meetingSeq}==`,
        host_id: ZOOM_HOST_USER,
        topic: call.body?.topic,
        type: 2,
        join_url: `https://us02web.zoom.us/j/${id}?pwd=secretpwd${meetingSeq}`,
        start_url: `https://us02web.zoom.us/s/${id}?zak=never-stored`,
        password: call.body?.password,
      },
      201,
    );
  }
  if (call.method === "GET" && path.startsWith("/meetings/")) {
    startSeq += 1;
    const id = path.split("/")[2].split("?")[0];
    return json({ id: Number(id), uuid: "u", host_id: ZOOM_HOST_USER, topic: "t", type: 2, join_url: "https://zoom.us/j/1", start_url: `https://us02web.zoom.us/s/${id}?zak=fresh${startSeq}`, status: zoomMeetingStatus });
  }
  if (call.method === "PATCH" || call.method === "DELETE") return new Response(null, { status: 204 });
  throw new Error(`Unexpected Zoom call in test: ${call.method} ${call.url}`);
}

beforeEach(() => {
  tables.clear();
  calls = [];
  failNext = null;
  meetingSeq = 0;
  startSeq = 0;
  zoomMeetingStatus = "waiting";
  Object.assign(process.env, FAKE_ENV);
  delete process.env.ZOOM_ALTERNATIVE_HOST_EMAILS;
  token.clearZoomTokenCache();
  global.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const call: Call = { url, method: (init.method || "GET").toUpperCase(), body: typeof init.body === "string" ? JSON.parse(init.body) : null };
    calls.push(call);
    return zoomResponder(call);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = originalFetch;
});

// ── Fixtures ───────────────────────────────────────────────────────────────

const MIN = 60_000;
const OTHER_COHORT = "another-cohort-2027";

function seedHost(overrides: Record<string, unknown> = {}) {
  const host = { id: `host_${table("zoomHost").length + 1}`, zoomUserId: ZOOM_HOST_USER, email: "host@example.test", licensed: true, active: true, createdAt: new Date(), updatedAt: new Date(), ...overrides };
  table("zoomHost").push(host);
  return host;
}
function seedCohorts() {
  table("sirahCohort").push({ batchCode: SIRAH_BATCH }, { batchCode: OTHER_COHORT });
}
function seedCourse() {
  const course = { id: "course_sirah", slug: SIRAH_SLUG };
  table("course").push(course);
  return course;
}
let userSeq = 0;
/** A signed-in user; returns the cookie value. */
function seedUser(email: string, role = "STUDENT") {
  userSeq += 1;
  const user = { id: `user_${userSeq}`, email, fullName: `User ${userSeq}`, role, status: "ACTIVE" };
  table("user").push(user);
  const cookie = `tok_${userSeq}_${randomBytes(4).toString("hex")}`;
  table("session").push({ id: `s_${userSeq}`, userId: user.id, tokenHash: createHash("sha256").update(cookie).digest("hex"), expiresAt: new Date(Date.now() + 3600_000) });
  return { user, cookie };
}
function seedOrder(userId: string, overrides: Record<string, unknown> = {}) {
  table("sirahOrder").push({
    id: `order_${userId}`,
    userId,
    courseId: "course_sirah",
    batchCode: SIRAH_BATCH,
    plan: "ANNUAL",
    method: "STRIPE",
    paymentState: "PAID",
    enrolmentState: "ACTIVE",
    paidCount: 1,
    registrationId: null,
    archivedAt: null,
    accessEndsAt: null,
    programmeStart: null,
    programmeEnd: null,
    cycleBillingDay: null,
    cycleGraceDay: null,
    cycleFirstDueAt: null,
    createdAt: new Date(),
    ...overrides,
  });
}
function seedSession(startsAt: Date, overrides: Record<string, unknown> = {}) {
  const id = `sess_${table("lmsSession").length + 1}`;
  const joinUrl = `https://us02web.zoom.us/j/555?pwd=${id}`;
  const row = {
    id,
    cohortId: SIRAH_BATCH,
    title: "Week 1: Makkah before Islam",
    startsAt,
    durationMin: 90,
    status: "SCHEDULED",
    zoomHostId: "host_1",
    zoomMeetingId: "555",
    zoomMeetingUuid: "uuid555",
    joinUrlEncrypted: crypto.encryptField(joinUrl, crypto.sessionFieldContext(id, "joinUrl")),
    passcodeEncrypted: crypto.encryptField("1234567890", crypto.sessionFieldContext(id, "passcode")),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
  table("lmsSession").push(row);
  return { row, joinUrl };
}

const base = "http://localhost:3100";
const get = (path: string, headers: Record<string, string> = {}) => new Request(base + path, { headers });
const withCookie = (cookie: string) => ({ cookie: `ga_session=${cookie}` });
const join = (id: string, cookie?: string) =>
  joinRoute.GET(get(`/api/sirah/lms/sessions/${id}/join`, cookie ? withCookie(cookie) : {}), { params: Promise.resolve({ id }) });
const start = (id: string, headers: Record<string, string> = {}, query = "") =>
  startRoute.GET(get(`/api/sirah/lms/sessions/${id}/start${query}`, headers), { params: Promise.resolve({ id }) });
const teacherJoin = (id: string, headers: Record<string, string> = {}) =>
  teacherJoinRoute.GET(get(`/api/sirah/lms/sessions/${id}/teacher-join`, headers), { params: Promise.resolve({ id }) });
const cohost = (id: string, headers: Record<string, string> = {}) =>
  cohostRoute.GET(get(`/api/sirah/lms/sessions/${id}/cohost`, headers), { params: Promise.resolve({ id }) });

// ── Encryption ─────────────────────────────────────────────────────────────

describe("field encryption", () => {
  test("round-trips, uses a fresh IV each time and never contains the plaintext", () => {
    const url = "https://us02web.zoom.us/j/123?pwd=abc";
    const a = crypto.encryptField(url, "ctx");
    const b = crypto.encryptField(url, "ctx");
    assert.notEqual(a, b);
    assert.ok(a.startsWith("v1."));
    assert.ok(!a.includes("zoom") && !a.includes("abc"));
    assert.equal(crypto.decryptField(a, "ctx"), url);
    assert.equal(crypto.decryptField(b, "ctx"), url);
    assert.equal(crypto.decryptField(crypto.encryptField("", "ctx"), "ctx"), "");
  });

  test("rejects a wrong context, a wrong key and tampered data", () => {
    const stored = crypto.encryptField("1234567890", crypto.sessionFieldContext("s1", "passcode"));
    assert.throws(() => crypto.decryptField(stored, crypto.sessionFieldContext("s2", "passcode")), crypto.LmsFieldCryptoError);
    assert.throws(() => crypto.decryptField(stored, crypto.sessionFieldContext("s1", "joinUrl")), crypto.LmsFieldCryptoError);
    assert.throws(() => crypto.decryptField(stored, crypto.sessionFieldContext("s1", "passcode"), randomBytes(32)), crypto.LmsFieldCryptoError);
    const parts = stored.split(".");
    const data = Buffer.from(parts[3], "base64url");
    data[0] ^= 1;
    parts[3] = data.toString("base64url");
    assert.throws(() => crypto.decryptField(parts.join("."), crypto.sessionFieldContext("s1", "passcode")), crypto.LmsFieldCryptoError);
    assert.throws(() => crypto.decryptField("plain-text", ""), /unknown format/);
  });

  test("key: base64 or hex accepted; missing or malformed named without the value", () => {
    const hex = randomBytes(32).toString("hex");
    assert.equal(crypto.lmsFieldKey({ LMS_FIELD_ENCRYPTION_KEY: hex }).length, 32);
    assert.equal(crypto.lmsFieldKey({ LMS_FIELD_ENCRYPTION_KEY: FIELD_KEY }).length, 32);
    assert.throws(() => crypto.lmsFieldKey({}), /missing or empty LMS_FIELD_ENCRYPTION_KEY/);
    assert.throws(
      () => crypto.lmsFieldKey({ LMS_FIELD_ENCRYPTION_KEY: "too-short-secret" }),
      (error: Error) => /32 bytes/.test(error.message) && !error.message.includes("too-short-secret"),
    );
  });
});

// ── Host registration ──────────────────────────────────────────────────────

describe("zoom host registration", () => {
  test("resolves ZOOM_DEFAULT_HOST_USER_ID via the users API and upserts idempotently", async () => {
    const first = await hosts.registerDefaultZoomHost();
    assert.equal(apiCalls()[0].method, "GET");
    assert.equal(apiCalls()[0].url, "https://api.zoom.us/v2/users/host%40example.test");
    assert.equal(first.zoomUserId, ZOOM_HOST_USER);
    assert.equal(first.licensed, true);
    assert.equal(first.active, true);
    await hosts.registerDefaultZoomHost();
    assert.equal(table("zoomHost").length, 1);
  });

  test("licensed is false unless the Zoom user type is Licensed (2)", () => {
    assert.equal(hosts.toResolvedHost({ id: "u", email: "e", type: 1 }).licensed, false);
    assert.equal(hosts.toResolvedHost({ id: "u", email: "e", type: 2 }).licensed, true);
  });
});

// ── Session service ────────────────────────────────────────────────────────

describe("session service", () => {
  const T0 = new Date("2026-12-06T18:00:00Z");
  const input = (overrides: Partial<import("../lib/lms/sessions").CreateSessionInput> = {}) => ({
    cohortId: SIRAH_BATCH,
    title: "Week 1",
    startsAt: T0,
    durationMin: 90,
    hostId: "host_1",
    ...overrides,
  });
  beforeEach(() => {
    seedHost();
    seedCohorts();
  });

  test("create schedules a type-2 Zoom meeting under the host with the LMS settings, and encrypts link and passcode", async () => {
    const row = await sessions.createSession(input());
    const [create] = apiCalls();
    assert.equal(apiCalls().length, 1);
    assert.equal(create.method, "POST");
    assert.equal(create.url, `https://api.zoom.us/v2/users/${ZOOM_HOST_USER}/meetings`);
    assert.equal(create.body?.type, 2);
    assert.equal(create.body?.topic, "Week 1");
    assert.equal(create.body?.start_time, "2026-12-06T18:00:00Z");
    assert.equal(create.body?.timezone, "UTC");
    assert.equal(create.body?.duration, 90);
    assert.match(String(create.body?.password), /^\d{10}$/);
    const settings = create.body?.settings as Record<string, unknown>;
    // Manual recording: the host starts cloud recording when they choose.
    assert.equal(settings.auto_recording, "none");
    assert.equal(settings.waiting_room, sessions.LMS_WAITING_ROOM);
    assert.equal(settings.join_before_host, sessions.LMS_JOIN_BEFORE_HOST);
    assert.equal(settings.mute_upon_entry, true);

    assert.equal(row.status, "SCHEDULED");
    assert.equal(row.zoomMeetingId, "900000001");
    assert.equal(row.zoomMeetingUuid, "uuid1==");
    const stored = table("lmsSession")[0];
    assert.ok(!String(stored.joinUrlEncrypted).includes("zoom.us"));
    assert.equal(crypto.decryptField(String(stored.joinUrlEncrypted), crypto.sessionFieldContext(row.id, "joinUrl")), "https://us02web.zoom.us/j/900000001?pwd=secretpwd1");
    assert.equal(crypto.decryptField(String(stored.passcodeEncrypted), crypto.sessionFieldContext(row.id, "passcode")), create.body?.password);
    assert.ok(!JSON.stringify(stored).includes("zak="), "start_url is never stored");
  });

  test("create: a Zoom failure leaves no row behind", async () => {
    failNext = { method: "POST", status: 400, body: { code: 300, message: "Invalid meeting" } };
    await assert.rejects(sessions.createSession(input()), (error: InstanceType<typeof sessions.LmsSessionError>) => error.code === "ZOOM" && error.status === 502);
    assert.equal(table("lmsSession").length, 0);
  });

  test("create: validates input, cohort and host before calling Zoom", async () => {
    await assert.rejects(sessions.createSession(input({ title: "  " })), { code: "INVALID" });
    await assert.rejects(sessions.createSession(input({ durationMin: 0 })), { code: "INVALID" });
    await assert.rejects(sessions.createSession(input({ durationMin: 1.5 })), { code: "INVALID" });
    await assert.rejects(sessions.createSession(input({ startsAt: new Date("nope") })), { code: "INVALID" });
    await assert.rejects(sessions.createSession(input({ cohortId: "missing" })), { code: "NOT_FOUND" });
    await assert.rejects(sessions.createSession(input({ hostId: "missing" })), { code: "NOT_FOUND" });
    seedHost({ id: "host_off", zoomUserId: "other", active: false });
    await assert.rejects(sessions.createSession(input({ hostId: "host_off" })), { code: "HOST_INACTIVE" });
    delete process.env.LMS_FIELD_ENCRYPTION_KEY;
    await assert.rejects(sessions.createSession(input()), /LMS_FIELD_ENCRYPTION_KEY/);
    assert.equal(apiCalls().length, 0);
    assert.equal(table("lmsSession").length, 0);
  });

  test("overlap guard refuses an overlapping session on the same host, with a clear error and no Zoom call", async () => {
    await sessions.createSession(input()); // 18:00-19:30
    calls = [];
    await assert.rejects(
      sessions.createSession(input({ title: "Clash", startsAt: new Date(T0.getTime() + 60 * MIN) })),
      (error: InstanceType<typeof sessions.LmsSessionError>) =>
        error.code === "OVERLAP" && error.status === 409 && /already has "Week 1"/.test(error.message) && /cannot run two classes at once/.test(error.message),
    );
    await assert.rejects(sessions.createSession(input({ startsAt: new Date(T0.getTime() - 30 * MIN), durationMin: 31 })), { code: "OVERLAP" });
    await assert.rejects(sessions.createSession(input({ startsAt: new Date(T0.getTime() - 30 * MIN), durationMin: 240 })), { code: "OVERLAP" });
    assert.equal(apiCalls().length, 0);
    assert.equal(table("lmsSession").length, 1);
  });

  test("overlap guard allows back-to-back sessions, other hosts, and slots freed by cancellation", async () => {
    const first = await sessions.createSession(input());
    await sessions.createSession(input({ title: "After", startsAt: new Date(T0.getTime() + 90 * MIN) }));
    await sessions.createSession(input({ title: "Before", startsAt: new Date(T0.getTime() - 30 * MIN), durationMin: 30 }));
    seedHost({ id: "host_2", zoomUserId: ZOOM_HOST_USER + "_2" });
    // Same time on another host does not conflict (the guard is per host).
    assert.equal(await sessions.findHostOverlap((await import("../lib/prisma")).prisma, "host_2", T0, 90), null);
    await sessions.cancelSession(first.id);
    await sessions.createSession(input({ title: "Replacement" }));
    assert.equal(table("lmsSession").filter((r) => r.status !== "CANCELLED").length, 3);
  });

  test("update patches only the changed fields in Zoom and the row", async () => {
    const row = await sessions.createSession(input());
    calls = [];
    const later = new Date(T0.getTime() + 24 * 60 * MIN);
    const updated = await sessions.updateSession(row.id, { title: "Week 1 (moved)", startsAt: later, durationMin: 90 });
    assert.equal(apiCalls().length, 1);
    const [patch] = apiCalls();
    assert.equal(patch.method, "PATCH");
    assert.equal(patch.url, "https://api.zoom.us/v2/meetings/900000001");
    assert.deepEqual(patch.body, { topic: "Week 1 (moved)", start_time: zoomTime(later), timezone: "UTC" });
    assert.equal(updated.title, "Week 1 (moved)");
    assert.equal(updated.startsAt.getTime(), later.getTime());

    calls = [];
    await sessions.updateSession(row.id, { title: "Week 1 (moved)" });
    assert.equal(apiCalls().length, 0, "no-op update makes no Zoom call");
  });

  test("update refuses an overlap (excluding itself) and leaves Zoom and the row alone", async () => {
    const a = await sessions.createSession(input());
    const b = await sessions.createSession(input({ title: "B", startsAt: new Date(T0.getTime() + 120 * MIN) }));
    calls = [];
    await sessions.updateSession(a.id, { durationMin: 120 }); // ends exactly when B starts: fine
    await assert.rejects(sessions.updateSession(b.id, { startsAt: new Date(T0.getTime() + 60 * MIN) }), { code: "OVERLAP" });
    assert.equal(apiCalls().length, 1, "only the allowed update reached Zoom");
    assert.equal((table("lmsSession").find((r) => r.id === b.id)!.startsAt as Date).getTime(), T0.getTime() + 120 * MIN);
  });

  test("update: a Zoom failure reverts the row", async () => {
    const row = await sessions.createSession(input());
    failNext = { method: "PATCH", status: 400 };
    await assert.rejects(sessions.updateSession(row.id, { title: "New", durationMin: 60 }), { code: "ZOOM" });
    const stored = table("lmsSession").find((r) => r.id === row.id)!;
    assert.equal(stored.title, "Week 1");
    assert.equal(stored.durationMin, 90);
  });

  test("cancel deletes the Zoom meeting, marks CANCELLED, keeps the row, and is idempotent", async () => {
    const row = await sessions.createSession(input());
    calls = [];
    const cancelled = await sessions.cancelSession(row.id);
    assert.equal(apiCalls().length, 1);
    assert.equal(apiCalls()[0].method, "DELETE");
    assert.match(apiCalls()[0].url, /^https:\/\/api\.zoom\.us\/v2\/meetings\/900000001\?/);
    assert.equal(cancelled.status, "CANCELLED");
    assert.equal(table("lmsSession").length, 1);
    calls = [];
    await sessions.cancelSession(row.id);
    assert.equal(apiCalls().length, 0);
    await assert.rejects(sessions.updateSession(row.id, { title: "x" }), { code: "CONFLICT" });
  });

  test("cancel tolerates a meeting already deleted in Zoom, but not other Zoom errors", async () => {
    const a = await sessions.createSession(input());
    const b = await sessions.createSession(input({ title: "B", startsAt: new Date(T0.getTime() + 180 * MIN) }));
    failNext = { method: "DELETE", status: 404, body: { code: 3001, message: "Meeting does not exist" } };
    assert.equal((await sessions.cancelSession(a.id)).status, "CANCELLED");
    failNext = { method: "DELETE", status: 500 };
    await assert.rejects(sessions.cancelSession(b.id), { code: "ZOOM" });
    assert.equal(table("lmsSession").find((r) => r.id === b.id)!.status, "SCHEDULED");
  });
});

function zoomTime(date: Date) {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

// ── Join route ─────────────────────────────────────────────────────────────

describe("join route", () => {
  beforeEach(() => {
    seedHost();
    seedCohorts();
    seedCourse();
  });
  const openNow = () => new Date(Date.now() + 5 * MIN); // starts in 5 minutes: inside the window

  test("redirects an enrolled, paid student inside the window, logs intent, and never puts the URL in a body", async () => {
    const { user, cookie } = seedUser("student@example.test");
    seedOrder(user.id);
    const { row, joinUrl } = seedSession(openNow());
    const response = await join(row.id, cookie);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), joinUrl);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(await response.text(), "");
    const intents = table("sessionJoinIntent");
    assert.equal(intents.length, 1);
    assert.equal(intents[0].sessionId, row.id);
    assert.equal(intents[0].userId, user.id);
    assert.ok(intents[0].at instanceof Date);
    assert.equal(apiCalls().length, 0, "join never calls Zoom");
  });

  test("requires a signed-in student", async () => {
    const { row } = seedSession(openNow());
    const response = await join(row.id);
    assert.equal(response.status, 401);
    assert.match(await response.text(), /sign in/i);
    const bogus = await join(row.id, "not-a-real-token");
    assert.equal(bogus.status, 401);
    assert.equal(table("sessionJoinIntent").length, 0);
  });

  test("refuses students without an active, paid enrolment in this cohort (existing rule)", async () => {
    const { row, joinUrl } = seedSession(openNow());
    const cases: [string, Record<string, unknown> | null][] = [
      ["no order", null],
      ["unpaid", { paidCount: 0, paymentState: "UNPAID" }],
      ["pending enrolment", { enrolmentState: "PENDING" }],
      ["cancelled access", { accessEndsAt: new Date(Date.now() - MIN) }],
      ["other cohort", { batchCode: OTHER_COHORT }],
      ["archived", { archivedAt: new Date() }],
    ];
    for (const [label, order] of cases) {
      const { user, cookie } = seedUser(`${label.replace(/\s/g, "-")}@example.test`);
      if (order) seedOrder(user.id, order);
      const response = await join(row.id, cookie);
      assert.equal(response.status, 403, label);
      const body = await response.text();
      assert.match(body, /Not enrolled/, label);
      assert.ok(!body.includes(joinUrl), label);
    }
    assert.equal(table("sessionJoinIntent").length, 0);
  });

  test("a legacy ACTIVE enrolment (no order) is admitted to the catalog batch only", async () => {
    const { user, cookie } = seedUser("legacy@example.test");
    table("enrollment").push({ id: "enr_1", userId: user.id, courseId: "course_sirah", registrationId: "reg_1", status: "ACTIVE" });
    const { row } = seedSession(openNow());
    assert.equal((await join(row.id, cookie)).status, 302);
    const { row: other } = seedSession(new Date(Date.now() + 5 * MIN + 200 * MIN), { cohortId: OTHER_COHORT });
    assert.equal(await access.studentMayJoinCohort(user.id, OTHER_COHORT), false);
    assert.equal((await join(other.id, cookie)).status, 403);
  });

  test("enforces the window: 10 minutes before start until start + duration", async () => {
    const { user, cookie } = seedUser("window@example.test");
    seedOrder(user.id);
    const early = seedSession(new Date(Date.now() + 20 * MIN)).row;
    const res = await join(early.id, cookie);
    assert.equal(res.status, 409);
    assert.match(await res.text(), /Not open yet/);

    // The window is 10 minutes: 14 minutes out is still closed, 9 minutes out is open.
    const notYet = seedSession(new Date(Date.now() + 14 * MIN), { zoomHostId: "host_1" }).row;
    assert.equal((await join(notYet.id, cookie)).status, 409);
    const justOpen = seedSession(new Date(Date.now() + 9 * MIN), { zoomHostId: "host_1" }).row;
    assert.equal((await join(justOpen.id, cookie)).status, 302);

    const running = seedSession(new Date(Date.now() - 80 * MIN)).row; // 90-minute class, 10 left
    assert.equal((await join(running.id, cookie)).status, 302);

    const ended = seedSession(new Date(Date.now() - 91 * MIN)).row;
    const endedRes = await join(ended.id, cookie);
    assert.equal(endedRes.status, 409);
    assert.match(await endedRes.text(), /has ended/);
    assert.equal(table("sessionJoinIntent").length, 2);

    const now = new Date("2026-12-06T18:00:00Z");
    const s = { startsAt: now, durationMin: 60 };
    assert.equal(access.joinWindow(s, new Date(now.getTime() - 10 * MIN - 1)), "not_open");
    assert.equal(access.joinWindow(s, new Date(now.getTime() - 10 * MIN)), "open");
    assert.equal(access.joinWindow(s, new Date(now.getTime() + 60 * MIN - 1)), "open");
    assert.equal(access.joinWindow(s, new Date(now.getTime() + 60 * MIN)), "ended");
  });

  test("cancelled, ENDED, unknown and not-yet-provisioned sessions do not redirect", async () => {
    const { user, cookie } = seedUser("states@example.test");
    seedOrder(user.id);
    assert.equal((await join(seedSession(openNow(), { status: "CANCELLED" }).row.id, cookie)).status, 410);
    assert.equal((await join(seedSession(openNow(), { status: "ENDED" }).row.id, cookie)).status, 409);
    assert.equal((await join("missing", cookie)).status, 404);
    assert.equal((await join(seedSession(openNow(), { joinUrlEncrypted: null }).row.id, cookie)).status, 503);
    // A ciphertext moved from another row fails its context check.
    const donor = seedSession(openNow()).row;
    const moved = seedSession(openNow(), { joinUrlEncrypted: donor.joinUrlEncrypted }).row;
    assert.equal((await join(moved.id, cookie)).status, 503);
    // A non-Zoom URL is never redirected to.
    const evil = seedSession(openNow()).row;
    evil.joinUrlEncrypted = crypto.encryptField("https://evil.example/zoom.us", crypto.sessionFieldContext(evil.id, "joinUrl"));
    assert.equal((await join(evil.id, cookie)).status, 503);
    assert.equal(table("sessionJoinIntent").length, 0);
  });
});

// ── Start route ────────────────────────────────────────────────────────────

describe("start route", () => {
  beforeEach(() => {
    seedHost();
    seedCohorts();
  });

  test("the assigned host gets a fresh start_url from Zoom on every call, never stored", async () => {
    const { cookie } = seedUser("HOST@example.test");
    const { row } = seedSession(new Date(Date.now() + 60 * MIN));
    const first = await start(row.id, withCookie(cookie));
    const second = await start(row.id, withCookie(cookie));
    assert.equal(first.status, 302);
    assert.equal(first.headers.get("location"), "https://us02web.zoom.us/s/555?zak=fresh1");
    assert.equal(second.headers.get("location"), "https://us02web.zoom.us/s/555?zak=fresh2");
    assert.equal(first.headers.get("cache-control"), "private, no-store");
    // The LMS settings (waiting room off, muted) are re-applied before each start.
    assert.deepEqual(apiCalls().map((c) => `${c.method} ${c.url}`), [
      "PATCH https://api.zoom.us/v2/meetings/555",
      "GET https://api.zoom.us/v2/meetings/555",
      "PATCH https://api.zoom.us/v2/meetings/555",
      "GET https://api.zoom.us/v2/meetings/555",
    ]);
    const settings = apiCalls()[0].body?.settings as Record<string, unknown>;
    assert.equal(settings.waiting_room, false);
    assert.equal(settings.mute_upon_entry, true);
    assert.equal(settings.join_before_host, false);
    assert.ok(!JSON.stringify(table("lmsSession")).includes("zak="));
  });

  test("before the start, an admin (ADMIN_API_TOKEN), a manager or a teacher starts the class as its configured host", async () => {
    seedHost({ id: "host_2", zoomUserId: "zoomuser_other", email: "teacher@example.test" });
    const { row } = seedSession(new Date(Date.now() + 60 * MIN));
    const { cookie: reviewer } = seedUser("manager@example.test", "SIRAH_REVIEWER");
    const { cookie: teacher } = seedUser("teacher@example.test");
    for (const headers of [{ "x-admin-token": FAKE_ENV.ADMIN_API_TOKEN }, withCookie(reviewer), withCookie(teacher)]) {
      const response = await start(row.id, headers);
      assert.equal(response.status, 302);
      // The session's own meeting (under its ZoomHost), not the clicker's seat.
      assert.match(response.headers.get("location") ?? "", /^https:\/\/us02web\.zoom\.us\/s\/555\?zak=fresh\d$/);
    }
    // Settings are re-applied before each start, as for the assigned host.
    assert.deepEqual(apiCalls().map((c) => c.method), ["PATCH", "GET", "PATCH", "GET", "PATCH", "GET"]);
    assert.ok(apiCalls().every((c) => c.url.endsWith("/meetings/555")));
    assert.ok(!JSON.stringify(table("lmsSession")).includes("zak="));
  });

  test("a non-assigned staff member (manager or teacher) can start a not-live session before the assigned host", async () => {
    seedHost({ id: "host_2", zoomUserId: "zoomuser_other", email: "teacher@example.test" });
    const { row } = seedSession(new Date(Date.now() + 5 * MIN));
    const { cookie: teacher } = seedUser("teacher@example.test");
    const response = await start(row.id, withCookie(teacher));
    assert.equal(response.status, 302);
    assert.match(response.headers.get("location") ?? "", /^https:\/\/us02web\.zoom\.us\/s\/555\?zak=fresh\d$/);
  });

  test("a LIVE session routes every start request to the co-host join, never the host start link", async () => {
    const { row } = seedSession(new Date(Date.now() - 10 * MIN), { status: "LIVE" });
    seedHost({ id: "host_2", zoomUserId: "zoomuser_other", email: "teacher@example.test" });
    const { cookie: reviewer } = seedUser("manager@example.test", "SIRAH_REVIEWER");
    const { cookie: teacher } = seedUser("teacher@example.test");
    const { cookie: host } = seedUser("host@example.test");
    // Everyone, the assigned-host account included, so a second device never kicks the first.
    for (const headers of [{ "x-admin-token": FAKE_ENV.ADMIN_API_TOKEN }, withCookie(reviewer), withCookie(teacher), withCookie(host)]) {
      const response = await start(row.id, headers);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), `/api/sirah/lms/sessions/${row.id}/cohost`);
    }
    // The old ?confirm=1 alone no longer opens the host link.
    const legacy = await start(row.id, withCookie(host), "?confirm=1");
    assert.equal(legacy.headers.get("location"), `/api/sirah/lms/sessions/${row.id}/cohost`);
    assert.equal(apiCalls().length, 0, "no start_url is fetched");
  });

  test("force re-host on a live class warns first, and only the confirmed link moves the host seat", async () => {
    const { cookie } = seedUser("host@example.test");
    const { row } = seedSession(new Date(Date.now() - 10 * MIN), { status: "LIVE" });
    const warned = await start(row.id, withCookie(cookie), "?rehost=1");
    assert.equal(warned.status, 409);
    assert.equal(warned.headers.get("location"), null);
    const html = await warned.text();
    assert.match(html, /disconnect/i);
    assert.match(html, new RegExp(`/api/sirah/lms/sessions/${row.id}/cohost`));
    assert.match(html, /start\?rehost=1&amp;confirm=1/);
    assert.equal(apiCalls().length, 0);
    const confirmed = await start(row.id, withCookie(cookie), "?rehost=1&confirm=1");
    assert.equal(confirmed.status, 302);
    assert.match(confirmed.headers.get("location") ?? "", /^https:\/\/us02web\.zoom\.us\/s\/555\?zak=/);
    assert.deepEqual(apiCalls().map((c) => c.method), ["GET"], "settings are not re-applied mid-class");
  });

  test("started on Zoom before the webhook lands: the start request goes to the co-host join", async () => {
    const { row } = seedSession(new Date(Date.now() - 2 * MIN));
    const { cookie: reviewer } = seedUser("manager@example.test", "SIRAH_REVIEWER");
    const { cookie: host } = seedUser("host@example.test");
    zoomMeetingStatus = "started";
    for (const headers of [withCookie(reviewer), withCookie(host)]) {
      const response = await start(row.id, headers);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), `/api/sirah/lms/sessions/${row.id}/cohost`);
    }
    assert.equal((await start(row.id, withCookie(host), "?rehost=1")).status, 409);
    const forced = await start(row.id, withCookie(host), "?rehost=1&confirm=1");
    assert.equal(forced.status, 302);
    assert.match(forced.headers.get("location") ?? "", /zak=/);
  });

  test("students, community leads, wrong admin tokens and anonymous users are refused without a Zoom call", async () => {
    const { row } = seedSession(new Date(Date.now() + 60 * MIN));
    const { cookie: student } = seedUser("student@example.test");
    const { cookie: lead } = seedUser("lead@example.test", "SIRAH_VIEWER");
    assert.equal((await start(row.id)).status, 401);
    assert.equal((await start(row.id, { "x-admin-token": "wrong" })).status, 401);
    assert.equal((await start(row.id, withCookie(student))).status, 403);
    assert.equal((await start(row.id, withCookie(lead))).status, 403);
    assert.equal(apiCalls().length, 0);
  });

  test("an inactive host loses start access; cancelled and missing sessions do not redirect", async () => {
    const { cookie } = seedUser("host@example.test");
    const { row } = seedSession(new Date(Date.now() + 60 * MIN));
    table("zoomHost")[0].active = false;
    assert.equal((await start(row.id, withCookie(cookie))).status, 403);
    table("zoomHost")[0].active = true;
    const cancelled = seedSession(new Date(Date.now() + 300 * MIN), { status: "CANCELLED" }).row;
    assert.equal((await start(cancelled.id, withCookie(cookie))).status, 410);
    assert.equal((await start("missing", withCookie(cookie))).status, 404);
    assert.equal(apiCalls().length, 0);
  });

  test("a Zoom failure is a 502, not a redirect", async () => {
    const { cookie } = seedUser("host@example.test");
    const { row } = seedSession(new Date(Date.now() + 60 * MIN));
    failNext = { method: "GET", status: 404, body: { code: 3001, message: "Meeting does not exist" } };
    const response = await start(row.id, withCookie(cookie));
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("location"), null);
  });
});

// ── Co-host route ──────────────────────────────────────────────────────────

describe("co-host route", () => {
  beforeEach(() => {
    seedHost();
    seedCohorts();
  });

  const guestUrl = (meeting: string, pwd: string, name: string) =>
    `https://app.zoom.us/wc/${meeting}/join?pwd=${pwd}&un=${Buffer.from(name, "utf8").toString("base64url")}`;

  test("staff join a live class as a named guest (their TGA name), never the start link, and it is not student attendance", async () => {
    const { row } = seedSession(new Date(Date.now() - 10 * MIN), { status: "LIVE" });
    const { user, cookie: reviewer } = seedUser("manager@example.test", "SIRAH_REVIEWER");
    for (const [headers, name] of [
      [withCookie(reviewer), user.fullName],
      [{ "x-admin-token": FAKE_ENV.ADMIN_API_TOKEN }, "TGA staff"],
    ] as const) {
      const response = await cohost(row.id, headers);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), guestUrl("555", row.id, name));
    }
    assert.equal(apiCalls().length, 0, "no start_url is fetched");
    assert.equal(table("sessionJoinIntent").length, 0);
  });

  test("the co-host redirect carries the joiner's base64 display name and the meeting pwd, and is a valid Zoom URL", async () => {
    seedHost({ id: "host_2", zoomUserId: "zoomuser_other", email: "aisha.k@example.test" });
    const { user, cookie } = seedUser("aisha.k@example.test");
    user.fullName = "Āisha Khan";
    const { row } = seedSession(new Date(Date.now() - 10 * MIN), { status: "LIVE" });
    const location = (await cohost(row.id, withCookie(cookie))).headers.get("location") ?? "";
    assert.ok(access.isZoomUrl(location));
    const url = new URL(location);
    assert.equal(url.hostname, "app.zoom.us");
    assert.equal(url.pathname, "/wc/555/join");
    assert.equal(url.searchParams.get("pwd"), row.id);
    assert.equal(Buffer.from(url.searchParams.get("un") ?? "", "base64url").toString("utf8"), "Āisha Khan");
    // No full name: the part of the email before "@".
    user.fullName = "";
    const fallback = new URL((await cohost(row.id, withCookie(cookie))).headers.get("location") ?? "");
    assert.equal(Buffer.from(fallback.searchParams.get("un") ?? "", "base64url").toString("utf8"), "aisha.k");
  });

  test("namedGuestJoinUrl reads the meeting number from the join_url when none is given", () => {
    const url = new URL(access.namedGuestJoinUrl("https://us02web.zoom.us/j/91234567890?pwd=abc.1", "Sam") ?? "");
    assert.equal(url.toString(), "https://app.zoom.us/wc/91234567890/join?pwd=abc.1&un=U2Ft");
    assert.equal(access.namedGuestJoinUrl("https://us02web.zoom.us/my/room", "Sam"), null);
  });

  test("a teacher (another active host's account) may join as co-host", async () => {
    seedHost({ id: "host_2", zoomUserId: "zoomuser_other", email: "teacher@example.test" });
    const { cookie } = seedUser("teacher@example.test");
    const { row } = seedSession(new Date(Date.now() - 10 * MIN), { status: "LIVE" });
    assert.equal((await cohost(row.id, withCookie(cookie))).status, 302);
  });

  test("students and anonymous users are refused; the assigned-host account joins as co-host; closed classes do not redirect", async () => {
    const { row } = seedSession(new Date(Date.now() - 10 * MIN), { status: "LIVE" });
    const { cookie: student } = seedUser("student@example.test");
    const { user: hostUser, cookie: host } = seedUser("host@example.test");
    const { cookie: reviewer } = seedUser("manager@example.test", "SIRAH_REVIEWER");
    assert.equal((await cohost(row.id)).status, 401);
    assert.equal((await cohost(row.id, withCookie(student))).status, 403);
    // The start route sends a live class's host here, so the co-host route must let them in.
    const own = await cohost(row.id, withCookie(host));
    assert.equal(own.status, 302);
    assert.equal(own.headers.get("location"), guestUrl("555", row.id, hostUser.fullName));
    const later = seedSession(new Date(Date.now() + 120 * MIN)).row;
    assert.equal((await cohost(later.id, withCookie(reviewer))).status, 409);
    const cancelled = seedSession(new Date(Date.now() - 10 * MIN), { status: "CANCELLED" }).row;
    assert.equal((await cohost(cancelled.id, withCookie(reviewer))).status, 410);
  });
});

// ── Alternative hosts ──────────────────────────────────────────────────────

describe("alternative hosts", () => {
  const input = { cohortId: "", title: "Week 2", startsAt: new Date("2026-12-13T18:00:00Z"), durationMin: 60, hostId: "host_1" };
  beforeEach(() => {
    seedHost();
    seedCohorts();
    input.cohortId = SIRAH_BATCH;
  });

  test("other licensed hosts and ZOOM_ALTERNATIVE_HOST_EMAILS become alternative hosts, never the session's own host", async () => {
    seedHost({ id: "host_2", zoomUserId: "z2", email: "Teacher@Example.test", licensed: true });
    seedHost({ id: "host_3", zoomUserId: "z3", email: "basic@example.test", licensed: false });
    process.env.ZOOM_ALTERNATIVE_HOST_EMAILS = "staff@example.test, host@example.test; not-an-email ,teacher@example.test";
    assert.deepEqual(await sessions.lmsAlternativeHosts("host_1"), ["teacher@example.test", "staff@example.test"]);
    await sessions.createSession(input);
    const [create, patchCall] = apiCalls();
    assert.equal((create.body?.settings as Record<string, unknown>).waiting_room, false);
    assert.equal(patchCall.method, "PATCH");
    const settings = patchCall.body?.settings as Record<string, unknown>;
    assert.equal(settings.alternative_hosts, "teacher@example.test,staff@example.test");
    assert.equal(settings.alternative_hosts_email_notification, false);
    assert.equal(settings.waiting_room, false);
  });

  test("if Zoom refuses the alternative hosts, the session is still scheduled and the settings are applied without them", async () => {
    process.env.ZOOM_ALTERNATIVE_HOST_EMAILS = "outsider@example.test";
    failNext = { method: "PATCH", status: 400, body: { code: 1115, message: "Invalid alternative host" } };
    const row = await sessions.createSession(input);
    assert.equal(row.status, "SCHEDULED");
    const patches = apiCalls().filter((c) => c.method === "PATCH");
    assert.equal(patches.length, 2);
    assert.equal((patches[1].body?.settings as Record<string, unknown>).alternative_hosts, undefined);
    assert.equal(table("lmsSession").length, 1);
  });
});

// ── Teacher join route ─────────────────────────────────────────────────────

describe("teacher join route", () => {
  const openNow = () => new Date(Date.now() + 5 * MIN);
  beforeEach(() => {
    seedHost();
    seedCohorts();
  });

  test("the teacher gets the meeting's plain join link: no host token, start link, web client or Zoom API call", async () => {
    seedHost({ id: "host_2", zoomUserId: "zoomuser_other", email: "teacher@example.test" });
    // The class's own assigned host, and a teacher whose host record is another one.
    for (const email of ["host@example.test", "teacher@example.test"]) {
      const { cookie } = seedUser(email);
      // Inside the window but not started, and live.
      for (const { row, joinUrl } of [seedSession(new Date(Date.now() + 5 * MIN)), seedSession(new Date(Date.now() - 10 * MIN), { status: "LIVE" })]) {
        const response = await teacherJoin(row.id, withCookie(cookie));
        assert.equal(response.status, 302);
        assert.equal(response.headers.get("location"), joinUrl);
        const url = new URL(joinUrl);
        assert.equal(url.pathname, "/j/555");
        assert.deepEqual([...url.searchParams.keys()], ["pwd"], "meeting number and passcode only");
        assert.equal(await response.text(), "");
        assert.equal(response.headers.get("cache-control"), "private, no-store");
      }
    }
    assert.equal(calls.length, 0, "Zoom is never asked for a start_url or a token");
    assert.equal(table("sessionJoinIntent").length, 0, "not student attendance");
  });

  test("a stored link that is a start link, carries a ZAK or is not Zoom's is refused", async () => {
    const { cookie } = seedUser("host@example.test");
    for (const bad of ["https://us02web.zoom.us/s/555?zak=x", "https://us02web.zoom.us/s/555", "https://us02web.zoom.us/j/555?pwd=a&zak=x", "https://us02web.zoom.us/j/555?ZAK=x", "https://evil.example/j/555"]) {
      const { row } = seedSession(openNow());
      row.joinUrlEncrypted = crypto.encryptField(bad, crypto.sessionFieldContext(row.id, "joinUrl"));
      const response = await teacherJoin(row.id, withCookie(cookie));
      assert.equal(response.status, 503, bad);
      assert.equal(response.headers.get("location"), null);
      assert.ok(!(await response.text()).includes(bad));
    }
    assert.equal((await teacherJoin(seedSession(openNow(), { joinUrlEncrypted: null }).row.id, withCookie(cookie))).status, 503);
  });

  test("only teachers, and only while the class is open; an early click never offers the host start link", async () => {
    const { row } = seedSession(openNow());
    const { cookie: student } = seedUser("student@example.test");
    const { cookie: host } = seedUser("host@example.test");
    assert.equal((await teacherJoin(row.id)).status, 401);
    assert.equal((await teacherJoin(row.id, withCookie(student))).status, 403);
    assert.equal((await teacherJoin("missing", withCookie(host))).status, 404);
    const early = await teacherJoin(seedSession(new Date(Date.now() + 120 * MIN)).row.id, withCookie(host));
    assert.equal(early.status, 409);
    assert.doesNotMatch(await early.text(), /\/start/);
    assert.equal((await teacherJoin(seedSession(openNow(), { status: "ENDED" }).row.id, withCookie(host))).status, 409);
    assert.equal((await teacherJoin(seedSession(openNow(), { status: "CANCELLED" }).row.id, withCookie(host))).status, 410);
    table("zoomHost")[0].active = false;
    assert.equal((await teacherJoin(row.id, withCookie(host))).status, 403);
  });
});
