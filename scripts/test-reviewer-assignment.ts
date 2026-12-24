/**
 * Reviewer assignment and the Review Lead role: who may assign, the
 * self-review guard, a manager's own queue, the overview, and sharing out.
 * Real route handler and services against the in-memory Prisma stand-in.
 *   npm run test:reviewer-assignment
 */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
import { mayReviewStudent, planDistribution, sameAccount } from "../lib/lms/review-rules";
import { REVIEW_LEAD_GRANT } from "../lib/auth/review-lead-config";

const base = "https://tga.example";
const SUPER_TOKEN = "isolated-super-admin-token";
for (const key of Object.keys(process.env)) if (key.startsWith("SIRAH_") || key.startsWith("ADMIN_")) delete process.env[key];
Object.assign(process.env, { NEXT_PUBLIC_APP_URL: base, ADMIN_DASHBOARD_EMAIL: "owner@tga.example", ADMIN_DASHBOARD_PASSWORD: "x", ADMIN_DASHBOARD_SECRET: "isolated-admin-test-secret", ADMIN_API_TOKEN: SUPER_TOKEN });
installFakePrisma();
mock.module("next/headers", { namedExports: { cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }), headers: async () => new Headers() } });
/** The enrolled roster (its own rules are tested with the classroom gate). */
let enrolled: Row[] = [];
mock.module(pathToFileURL(path.resolve(__dirname, "../lib/lms/cohort-students.ts")).href, {
  namedExports: { enrolledStudentCohorts: async () => enrolled.map((u) => ({ id: u.id, email: u.email, fullName: u.fullName, timeZone: null, cohortId: "batch" })), cohortStudents: async () => [] },
});

let post: (request: Request) => Promise<Response>;
let createSession: typeof import("../lib/auth/session").createSession;
let service: typeof import("../services/reviewer-assignment.service");
let scope: typeof import("../lib/lms/review-scope");
before(async () => {
  ({ POST: post } = await import("../app/api/admin/sirah/reviewer-assignments/route"));
  ({ createSession } = await import("../lib/auth/session"));
  service = await import("../services/reviewer-assignment.service");
  scope = await import("../lib/lms/review-scope");
});
beforeEach(() => { tables.clear(); enrolled = []; });

type Person = Row & { id: string; email: string; fullName: string };
function user(role: string, fullName: string, isStudent = role === "STUDENT") {
  const row = { id: randomUUID(), email: `${fullName.toLowerCase().replace(/\W/g, ".")}@example.test`, fullName, role, status: "ACTIVE" } as Person;
  table("user").push(row);
  if (isStudent) enrolled.push(row);
  return row;
}
const manager = (name: string, isStudent = false) => user("SIRAH_REVIEWER", name, isStudent);
function lead(name: string, isStudent = false) {
  const row = manager(name, isStudent);
  table("roleGrant").push({ id: randomUUID(), userId: row.id, role: REVIEW_LEAD_GRANT, revokedAt: null });
  return row;
}
const actor = (role: "SUPER_ADMIN" | "ADMIN" | "REVIEW_LEAD" | "MANAGER" | "COMMUNITY_LEAD", who?: Person) => ({ role, id: who?.id ?? "env:super-admin", email: who?.email ?? "owner@tga.example", userId: who?.id ?? null, label: role });
const owner = (student: Person) => table("reviewerAssignment").find((row) => row.studentUserId === student.id)?.managerUserId;
const own = (student: Person, by: Person) => table("reviewerAssignment").push({ id: randomUUID(), studentUserId: student.id, managerUserId: by.id, assignedBy: "x", assignedAt: new Date() });
function work(student: Person, ...marks: { by: Person; score: number | null }[]) {
  const id = randomUUID();
  table("lmsTaskSubmission").push({ id, studentId: student.id, taskId: "t" });
  for (const mark of marks) table("lmsSubmissionStaffReview").push({ id: randomUUID(), submissionId: id, reviewerId: mark.by.id, qualityScore: mark.score, reviewedAt: new Date() });
}
async function call(who: Person | "super" | null, body: unknown, origin = base) {
  const headers: Record<string, string> = { origin, "content-type": "application/json" };
  if (who === "super") headers["x-admin-token"] = SUPER_TOKEN;
  else if (who) headers.cookie = `ga_session=${await createSession(who.id, 12)}`;
  return post(new Request(`${base}/api/admin/sirah/reviewer-assignments`, { method: "POST", headers, body: JSON.stringify(body) }));
}
const assign = (student: Person, to: Person) => ({ action: "ASSIGN", studentIds: [student.id], managerUserId: to.id });

test("the same person is matched by user id or by email, ignoring case", () => {
  assert.equal(sameAccount({ id: "a", email: "a@x.test" }, { id: "a", email: "b@x.test" }), true);
  assert.equal(sameAccount({ id: "a", email: " Sara@X.test" }, { id: "b", email: "sara@x.test" }), true);
  assert.equal(sameAccount({ id: "a", email: "a@x.test" }, { id: "b", email: "b@x.test" }), false);
  assert.equal(sameAccount({ id: "a", email: null }, { id: "b", email: "" }), false);
});

test("the self-review guard refuses giving a manager their own account, alone or in a batch", async () => {
  const both = manager("Sara Both", true);
  const amina = user("STUDENT", "Amina");
  for (const studentIds of [[both.id], [amina.id, both.id]]) {
    const refused = await call("super", { action: "ASSIGN", studentIds, managerUserId: both.id });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /own account/);
  }
  assert.equal(table("reviewerAssignment").length, 0, "a refused batch assigns nobody");
  // Someone else may review them.
  const other = manager("Other");
  assert.equal((await call("super", assign(both, other))).status, 200);
  assert.equal(owner(both), other.id);
  // A Review Lead is never assigned students, themselves included.
  const chief = lead("Chief", true);
  assert.equal((await call(chief, assign(chief, chief))).status, 404);
});

test("only the Super Admin, an Admin and a Review Lead can assign", async () => {
  const amina = user("STUDENT", "Amina");
  const first = manager("First");
  const second = manager("Second");
  const chief = lead("Chief");
  for (const refused of [null, amina, first, user("SIRAH_VIEWER", "Community")]) {
    assert.equal((await call(refused, assign(amina, first))).status, 403);
    assert.equal((await call(refused, { action: "DISTRIBUTE", managerUserIds: [first.id] })).status, 403);
  }
  assert.equal((await call(chief, assign(amina, first), "https://evil.example")).status, 403);
  assert.equal(table("reviewerAssignment").length, 0);
  // The service refuses too, whatever called it.
  await assert.rejects(service.assignStudents(actor("MANAGER", first), [amina.id], first.id), /can assign/);
  await assert.rejects(service.managersOverview(actor("MANAGER", first)), /can assign/);

  assert.equal((await call(chief, assign(amina, first))).status, 200);
  assert.equal(owner(amina), first.id);
  // Reassigning overwrites: still one owner, and the log keeps the old one.
  assert.equal((await call("super", assign(amina, second))).status, 200);
  assert.deepEqual(table("reviewerAssignment").map((row) => [row.studentUserId, row.managerUserId]), [[amina.id, second.id]]);
  const log = table("moderationAuditLog").filter((row) => row.action === "REVIEWER_ASSIGNED");
  assert.deepEqual(log.map((row) => row.actorRole), ["REVIEW_LEAD", "SUPER_ADMIN"]);
  assert.match(String(log[1].detail), new RegExp(first.id));
  const admin = user("STUDENT", "Delegated", false);
  table("roleGrant").push({ id: randomUUID(), userId: admin.id, role: "ADMIN_FULL", revokedAt: null });
  assert.equal((await call(admin, assign(amina, first))).status, 200);
});

test("the grant counts only while active and only on a Manager account", async () => {
  const amina = user("STUDENT", "Amina");
  const target = manager("Target");
  const former = lead("Former");
  table("roleGrant").find((row) => row.userId === former.id)!.revokedAt = new Date();
  const community = user("SIRAH_VIEWER", "Community");
  table("roleGrant").push({ id: randomUUID(), userId: community.id, role: REVIEW_LEAD_GRANT, revokedAt: null });
  for (const who of [former, community]) assert.equal((await call(who, assign(amina, target))).status, 403);
});

test("students go only to active Managers and Community Leads, and only enrolled students are assigned", async () => {
  const amina = user("STUDENT", "Amina");
  const gone = manager("Gone");
  gone.status = "SUSPENDED";
  for (const to of [gone, amina, lead("Chief")]) assert.equal((await call("super", assign(user("STUDENT", "Bilal"), to))).status, 404);
  assert.equal((await call("super", assign(user("STUDENT", "Not enrolled", false), manager("M")))).status, 404);
  const community = user("SIRAH_VIEWER", "Community");
  assert.equal((await call("super", assign(amina, community))).status, 200);
  assert.deepEqual((await service.reviewQueueFor(community.id)).students.map((s) => s.fullName), ["Amina"]);
  assert.equal((await call("super", { action: "ASSIGN", studentIds: [], managerUserId: "m" })).status, 400);
});

test("a manager's queue holds only their assigned students, with pending and reviewed counts", async () => {
  const me = manager("Me", true);
  const other = manager("Other");
  const [amina, bilal, dawud, esa] = ["Amina", "Bilal", "Dawud", "Esa"].map((name) => user("STUDENT", name));
  own(amina, me); own(bilal, me); own(dawud, other);
  own(me, me); // never possible through the service; still not shown
  work(amina, { by: me, score: 2 }); work(bilal); work(bilal); work(dawud); work(esa); work(me);
  const queue = await service.reviewQueueFor(me.id);
  assert.deepEqual(queue.students.map((s) => [s.fullName, s.pending, s.reviewed]), [["Bilal", 2, 0], ["Amina", 0, 1]]);
  assert.deepEqual([queue.pending, queue.reviewed], [2, 1]);
  assert.deepEqual(await service.reviewQueueFor(manager("New").id), { students: [], pending: 0, reviewed: 0 }, "no assignments: empty, not the roster");
});

test("review scope: Managers their students, others anyone, nobody but the Super Admin themselves", async () => {
  const me = manager("Me", true);
  const amina = user("STUDENT", "Amina");
  const bilal = user("STUDENT", "Bilal");
  own(amina, me); own(me, me);
  const may = async (who: ReturnType<typeof actor>) => { const s = await scope.reviewScope(who); return [amina, bilal, me].map((student) => mayReviewStudent(s, student)); };
  assert.deepEqual(await may(actor("MANAGER", me)), [true, false, false]);
  assert.deepEqual(await may(actor("REVIEW_LEAD", me)), [true, true, false]);
  assert.deepEqual(await may(actor("ADMIN", me)), [true, true, false]);
  assert.deepEqual(await may(actor("COMMUNITY_LEAD", me)), [true, true, false]);
  assert.deepEqual(await may(actor("SUPER_ADMIN")), [true, true, true]);
});

test("the overview counts each manager's students, waiting work, marking and average score", async () => {
  const chief = lead("Chief");
  const first = manager("First");
  const amina = user("STUDENT", "Amina");
  const bilal = user("STUDENT", "Bilal");
  const former = manager("Former");
  former.role = "STUDENT";
  own(amina, first); own(bilal, former);
  work(amina, { by: first, score: 1 }, { by: first, score: 3 }); // re-scored: only the 3 counts
  work(amina, { by: first, score: 2 }); work(amina, { by: first, score: null }); work(amina);
  const { managers, students } = await service.managersOverview(actor("REVIEW_LEAD", chief));
  const row = (who: Person) => managers.find((m) => m.id === who.id)!;
  assert.deepEqual([row(first).students, row(first).pending, row(first).reviewed, row(first).averageGiven], [1, 1, 3, 2.5]);
  assert.deepEqual([row(first).role, row(first).ownStudentId, row(chief)], ["MANAGER", null, undefined]);
  assert.equal(row(former), undefined);
  assert.equal(students.find((s) => s.id === bilal.id)!.managerId, null, "a former manager's student counts as unassigned");
});

test("sharing out fills the least loaded first, never gives anyone themselves, and keeps existing owners", async () => {
  const first = manager("First", true);
  const second = manager("Second");
  const students = ["A", "B", "C", "D"].map((name) => user("STUDENT", name));
  const former = manager("Former");
  former.status = "SUSPENDED";
  own(students[0], first); own(students[1], former);
  const response = await call(lead("Chief"), { action: "DISTRIBUTE", managerUserIds: [first.id, second.id] });
  assert.deepEqual(await response.json(), { assigned: 4, own: [{ reviewer: "First", givenTo: "Second" }] });
  assert.equal(owner(students[0]), first.id);
  assert.equal(owner(first), second.id);
  assert.equal(table("reviewerAssignment").length, 5, "one row per student");
  const load = [first, second].map((m) => table("reviewerAssignment").filter((row) => row.managerUserId === m.id).length).sort();
  assert.deepEqual(load, [2, 3]);
  // Only themselves to choose from: left unassigned.
  assert.deepEqual(planDistribution([{ id: "x", email: "X@a.test" }], [{ id: "y", email: "x@a.test", load: 0 }]), { plan: [], left: ["x"] });
});

const number = (to: Person, count: unknown) => ({ action: "ASSIGN_NUMBER", managerUserId: to.id, count });
const grantAdmin = (who: Person) => table("roleGrant").push({ id: randomUUID(), userId: who.id, role: "ADMIN_FULL", revokedAt: null });
const load = (who: Person) => table("reviewerAssignment").filter((row) => row.managerUserId === who.id).length;

test("only Managers and Community Leads are reviewers: no Admin, Review Lead or Super Admin, whatever their account", async () => {
  const amina = user("STUDENT", "Amina");
  const sara = manager("Sara");
  const community = user("SIRAH_VIEWER", "Community");
  const plainAdmin = user("STUDENT", "Plain Admin", false);
  const managerAdmin = manager("Manager Admin");
  const chief = lead("Chief");
  const owner = manager("Owner");
  owner.email = "owner@tga.example";
  grantAdmin(plainAdmin); grantAdmin(managerAdmin);
  own(amina, managerAdmin);
  const { managers, students } = await service.managersOverview(actor("REVIEW_LEAD", chief));
  assert.deepEqual(managers.map((m) => [m.id, m.role]).sort(), [[sara.id, "MANAGER"], [community.id, "COMMUNITY_LEAD"]].sort());
  assert.equal(students[0].managerId, null, "a student owned by an Admin counts as unassigned");
  // Every way of assigning refuses them.
  for (const no of [plainAdmin, managerAdmin, chief, owner])
    for (const body of [assign(amina, no), number(no, 1), { action: "DISTRIBUTE", managerUserIds: [sara.id, no.id] }]) assert.equal((await call("super", body)).status, 404);
  // Once no longer an Admin, they are a reviewer again.
  table("roleGrant").find((row) => row.userId === managerAdmin.id)!.revokedAt = new Date();
  assert.equal((await call("super", assign(amina, managerAdmin))).status, 200);
});

test("assign by number gives exactly N from the unassigned pool, and is capped at it", async () => {
  const sara = manager("Sara");
  const other = manager("Other");
  const chief = lead("Chief");
  const students = ["A", "B", "C", "D", "E"].map((name) => user("STUDENT", name));
  own(students[0], other);
  for (const bad of [5, 0, -1, 1.5, "2", null]) assert.equal((await call(chief, number(sara, bad))).status, 400);
  assert.match((await (await call(chief, number(sara, 5))).json()).error, /Only 4 students are unassigned/);
  assert.equal(load(sara), 0);
  for (const refused of [null, sara]) assert.equal((await call(refused, number(sara, 1))).status, 403);
  const response = await call(chief, number(sara, 3));
  assert.deepEqual(await response.json(), { assigned: 3, own: [] });
  assert.deepEqual([load(sara), load(other), table("reviewerAssignment").length], [3, 1, 4]);
  assert.equal((await call(chief, number(sara, 1))).status, 200);
  assert.match((await (await call(chief, number(sara, 1))).json()).error, /already assigned/);
});

test("assign by number skips the reviewer's own record and gives it to someone else", async () => {
  const aisha = manager("Aisha", true); // first in name order, so her record's turn comes first
  const other = manager("Other");
  for (const name of ["B", "C", "D"]) user("STUDENT", name);
  assert.deepEqual(await (await call("super", number(aisha, 2))).json(), { assigned: 2, own: [{ reviewer: "Aisha", givenTo: "Other" }] });
  assert.deepEqual([load(aisha), load(other), owner(aisha)], [2, 1, other.id]);

  // Nobody else can take it: left unassigned, and said so.
  tables.clear(); enrolled = [];
  const alone = manager("Alone", true);
  user("STUDENT", "Zed");
  assert.deepEqual(await (await call("super", number(alone, 2))).json(), { assigned: 1, own: [{ reviewer: "Alone", givenTo: null }] });
  assert.equal(owner(alone), undefined);
});

test("sharing out to one reviewer gives their own record to another eligible reviewer", async () => {
  const sara = manager("Sara", true);
  const unticked = manager("Unticked");
  const amina = user("STUDENT", "Amina");
  assert.deepEqual(await (await call("super", { action: "DISTRIBUTE", managerUserIds: [sara.id] })).json(), { assigned: 2, own: [{ reviewer: "Sara", givenTo: "Unticked" }] });
  assert.deepEqual([owner(sara), owner(amina)], [unticked.id, sara.id]);
});

test("a reviewer who is also a student: their record and its reviewer are shown, and it can be reassigned", async () => {
  const sara = manager("Sara", true);
  const [first, second] = [manager("First"), manager("Second")];
  own(sara, first);
  const shown = async () => {
    const { managers, students } = await service.managersOverview(actor("SUPER_ADMIN"));
    const id = managers.find((m) => m.id === sara.id)!.ownStudentId;
    return { id, reviewer: students.find((s) => s.id === id)?.managerId, managers, students };
  };
  let now = await shown();
  assert.deepEqual([now.id, now.reviewer], [sara.id, first.id]);
  assert.equal(now.managers.find((m) => m.id === first.id)!.ownStudentId, null);
  assert.equal((await call("super", assign(sara, sara))).status, 400);
  assert.equal((await call("super", assign(sara, second))).status, 200);
  now = await shown();
  assert.equal(now.reviewer, second.id);
});
