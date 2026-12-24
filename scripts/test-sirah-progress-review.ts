/**
 * Student progress: staff "Reviewed" marks on task submissions, through the
 * real route handler and helpers against the in-memory Prisma stand-in.
 *   node --experimental-test-module-mocks --conditions=react-server --import tsx --test scripts/test-sirah-progress-review.ts
 */
import assert from "node:assert/strict";
import test, { before, beforeEach, mock } from "node:test";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";

const base = "https://tga.example";
const SUPER_TOKEN = "isolated-super-admin-token";
for (const key of Object.keys(process.env))
  if (key.startsWith("SIRAH_") || key.startsWith("ADMIN_") || key === "RESEND_API_KEY")
    delete process.env[key];
Object.assign(process.env, {
  NEXT_PUBLIC_APP_URL: base,
  ADMIN_DASHBOARD_EMAIL: "owner@tga.example",
  ADMIN_DASHBOARD_PASSWORD: "owner-test-password",
  ADMIN_DASHBOARD_SECRET: "isolated-admin-test-secret",
  ADMIN_API_TOKEN: SUPER_TOKEN,
});
installFakePrisma();

// taskAdminRole() reads cookies() from next/headers: serve them from the request.
const pageRequest = new AsyncLocalStorage<Request>();
function currentRequest() {
  const request = pageRequest.getStore();
  if (!request) throw new Error("`cookies` was called outside a request scope.");
  return request;
}
function requestCookies() {
  const pairs = (currentRequest().headers.get("cookie") ?? "").split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf("=");
    return { name: part.slice(0, at), value: decodeURIComponent(part.slice(at + 1)) };
  });
  return {
    get: (name: string) => pairs.find((c) => c.name === name),
    getAll: (name?: string) => (name ? pairs.filter((c) => c.name === name) : pairs),
    has: (name: string) => pairs.some((c) => c.name === name),
    toString: () => pairs.map((c) => `${c.name}=${c.value}`).join("; "),
  };
}
mock.module("next/headers", {
  namedExports: {
    cookies: async () => requestCookies(),
    headers: async () => currentRequest().headers,
    draftMode: async () => ({ isEnabled: false, enable() {}, disable() {} }),
  },
});

type Handler = (request: Request) => Promise<Response>;
let post: Handler;
let createSession: typeof import("../lib/auth/session").createSession;
let reviewsForSubmissions: typeof import("../lib/lms/submission-reviews").reviewsForSubmissions;
before(async () => {
  ({ POST: post } = await import("../app/api/admin/sirah/progress-review/route"));
  ({ createSession } = await import("../lib/auth/session"));
  ({ reviewsForSubmissions } = await import("../lib/lms/submission-reviews"));
});
beforeEach(() => tables.clear());

function user(role: string) {
  const row: Row = { id: randomUUID(), email: `${role.toLowerCase()}-${randomUUID()}@example.test`, fullName: `${role} person`, role, status: "ACTIVE", passwordHash: "x", phoneCountryCode: "", phoneNumber: "", createdAt: new Date(), updatedAt: new Date() };
  table("user").push(row);
  return row as Row & { id: string; email: string; fullName: string };
}
const sessionFor = async (role: string) => {
  const u = user(role);
  return { user: u, session: await createSession(u.id, 12) };
};
function submission() {
  const row: Row = { id: randomUUID(), taskId: randomUUID(), studentId: user("STUDENT").id, answer: "My answer", link: null, submittedAt: new Date(), updatedAt: new Date() };
  table("lmsTaskSubmission").push(row);
  return row as Row & { id: string; studentId: string };
}
type As = { session?: string; superAdmin?: boolean; origin?: string };
function call(as: As, body: unknown) {
  const headers: Record<string, string> = { origin: as.origin ?? base, "content-type": "application/json" };
  if (as.session) headers.cookie = `ga_session=${as.session}`;
  if (as.superAdmin) headers["x-admin-token"] = SUPER_TOKEN;
  const request = new Request(`${base}/api/admin/sirah/progress-review`, { method: "POST", headers, body: JSON.stringify(body) });
  return pageRequest.run(request, () => post(request));
}
const reviews = () => table("lmsSubmissionStaffReview");

test("a Community Lead and a Manager can mark a submission reviewed; marks form a running list", async () => {
  const s = submission();
  const lead = await sessionFor("SIRAH_VIEWER");
  const manager = await sessionFor("SIRAH_REVIEWER");
  table("reviewerAssignment").push({ id: "a", studentUserId: s.studentId, managerUserId: manager.user.id });
  const first = await call(lead, { submissionId: s.id, comment: "  Clear and thoughtful.  " });
  assert.equal(first.status, 200, await first.clone().text());
  const body = await first.json();
  assert.equal(body.review.reviewerName, lead.user.fullName);
  assert.equal(body.review.reviewerRole, "COMMUNITY_LEAD");
  assert.equal(body.review.comment, "Clear and thoughtful.");
  const second = await call(manager, { submissionId: s.id });
  assert.equal(second.status, 200, await second.clone().text());
  assert.equal(reviews().length, 2);
  assert.deepEqual(reviews().map((r) => [r.submissionId, r.reviewerId, r.reviewerRole, r.comment]), [
    [s.id, lead.user.id, "COMMUNITY_LEAD", "Clear and thoughtful."],
    [s.id, manager.user.id, "MANAGER", null],
  ]);
  const map = await reviewsForSubmissions([s.id]);
  assert.equal(map.get(s.id)?.length, 2);
  // Each mark is in the activity log.
  assert.equal(table("moderationAuditLog").filter((r) => r.action === "TASK_SUBMISSION_REVIEWED").length, 2);
});

test("students, anonymous callers and other origins cannot mark; bad bodies and unknown submissions are refused", async () => {
  const s = submission();
  const student = await sessionFor("STUDENT");
  const lead = await sessionFor("SIRAH_VIEWER");
  assert.equal((await call(student, { submissionId: s.id })).status, 403);
  assert.equal((await call({}, { submissionId: s.id })).status, 403);
  assert.equal((await call({ ...lead, origin: "https://evil.example" }, { submissionId: s.id })).status, 403);
  assert.equal((await call(lead, { submissionId: s.id, comment: "x".repeat(1001) })).status, 400);
  assert.equal((await call(lead, { submissionId: s.id, reviewed: false })).status, 400);
  assert.equal((await call(lead, { submissionId: "missing" })).status, 404);
  assert.equal(reviews().length, 0);
});

test("a score is saved with the mark; a 3 needs a one-line reason and other scores drop it", async () => {
  const s = submission();
  const lead = await sessionFor("SIRAH_VIEWER");
  const zero = await call(lead, { submissionId: s.id, qualityScore: 0, scoreNote: "not kept" });
  assert.equal(zero.status, 200, await zero.clone().text());
  const { review } = await zero.json();
  assert.equal(review.qualityScore, 0);
  assert.equal(review.scoreNote, null);
  for (const scoreNote of [undefined, "   "]) {
    const refused = await call(lead, { submissionId: s.id, qualityScore: 3, scoreNote });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /reason/);
  }
  for (const qualityScore of [-1, 4, 1.5, "2"]) assert.equal((await call(lead, { submissionId: s.id, qualityScore })).status, 400);
  assert.equal((await call(lead, { submissionId: s.id, qualityScore: 3, scoreNote: "Linked it to\nBadr" })).status, 200);
  assert.deepEqual(reviews().map((r) => [r.qualityScore, r.scoreNote]), [[0, null], [3, "Linked it to Badr"]]);
  assert.deepEqual((await reviewsForSubmissions([s.id])).get(s.id)?.map((r) => r.qualityScore), [0, 3]);
});

test("course access starts at the current order's activation or grace grant, not an earlier batch's", async () => {
  const { courseAccessStarts } = await import("../lib/lms/access-start");
  const { SIRAH_SLUG } = await import("../lib/sirah/catalog");
  const at = (n: number) => new Date(Date.UTC(2026, 10, n));
  table("course").push({ id: "sirah", slug: SIRAH_SLUG }, { id: "other", slug: "other" });
  const order = (userId: string, createdAt: Date, extra: Row = {}) => table("sirahOrder").push({ id: randomUUID(), userId, courseId: "sirah", registrationId: null, graceAccessGrantedAt: null, archivedAt: null, createdAt, ...extra });
  const enrol = (userId: string, registrationId: string, activatedAt: Date, courseId = "sirah") => table("enrollment").push({ id: randomUUID(), userId, courseId, registrationId, activatedAt });
  order("linked", at(1), { registrationId: "r1" }); enrol("linked", "r1", at(4));
  order("earlierBatch", at(6), { registrationId: "r2" }); enrol("earlierBatch", "r-old", at(1));
  order("grace", at(1), { registrationId: "r3", graceAccessGrantedAt: at(2) }); enrol("grace", "r3", at(9));
  order("rejoined", at(1)); order("rejoined", at(8));
  enrol("legacy", "r5", at(3)); enrol("otherCourse", "r6", at(3), "other");
  const starts = await courseAccessStarts(["linked", "earlierBatch", "grace", "rejoined", "legacy", "otherCourse"]);
  assert.deepEqual(Object.fromEntries(starts), { linked: at(4), earlierBatch: at(6), grace: at(2), rejoined: at(8), legacy: at(3) });
});

test("a Manager scores only assigned students; a Review Lead anyone but themselves", async () => {
  const s = submission();
  const manager = await sessionFor("SIRAH_REVIEWER");
  const score = (as: As, id = s.id) => call(as, { submissionId: id, qualityScore: 2 });
  assert.equal((await score(manager)).status, 403, "not assigned to them");
  table("roleGrant").push({ id: "g", userId: manager.user.id, role: "REVIEW_LEAD", revokedAt: null });
  assert.equal((await score(manager)).status, 200);
  assert.equal(reviews()[0].reviewerRole, "REVIEW_LEAD");
  // Their own work, as a student: refused as a Review Lead and as an assigned Manager.
  const own = submission();
  table("lmsTaskSubmission").find((r) => r.id === own.id)!.studentId = manager.user.id;
  assert.equal((await score(manager, own.id)).status, 403);
  table("roleGrant")[0].revokedAt = new Date();
  table("reviewerAssignment").push({ id: "a", studentUserId: manager.user.id, managerUserId: manager.user.id });
  assert.equal((await score(manager, own.id)).status, 403);
});
