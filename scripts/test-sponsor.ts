/** Sponsors (Phase 5): canViewSponsoredProgress, the dashboard gate, read-only
 * file access, and the admin rules. Real lib/sponsor modules on the Prisma
 * fake; the classwork and enrolment rules they compose are doubles. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
installFakePrisma();

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
let adminRole: "SUPER_ADMIN" | "MANAGER" | null = null;
let identity: { id: string; email: string; fullName: string } | null = null;
const signed: string[] = [];

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => identity } });
mock.module(file("../lib/lms/task-admin-access.ts"), { namedExports: { taskAdminRole: async () => adminRole } });
mock.module(file("../services/sirah-classroom-email.service.ts"), {
  namedExports: { listEnrolledStudents: async () => [{ id: "maryam", email: "m@example.test", fullName: "Maryam" }, { id: "bilal", email: "b@example.test", fullName: "Bilal" }] },
});
mock.module(file("../lib/lms/access.ts"), { namedExports: { sirahStudentCohortAccess: async () => ({ allowed: true, cohortId: "A" }) } });
mock.module(file("../lib/lms/tasks.ts"), {
  namedExports: { studentTaskList: async (studentId: string) => [{ id: "t1", title: "Map", type: "worksheet", dueAt: null, submissions: studentId === "maryam" ? [{ submittedAt: new Date(), status: "RELEASED", reviewOutcome: "COMPLETE" }] : [] }] },
});
mock.module(file("../lib/classwork/policy.ts"), {
  namedExports: {
    loadSubmissionRef: async (id: string) => (table("lmsTaskSubmission").find((s) => s.id === id) as { id: string; taskId: string; studentId: string } | undefined) ?? null,
    // The student's own visibility rule: always their own work here.
    canViewSubmission: async (viewer: { actorId: string } | null, ref: { studentId: string } | null) => Boolean(viewer && ref && viewer.actorId === ref.studentId),
  },
});
mock.module(file("../lib/classwork/review.ts"), {
  namedExports: {
    loadSubmission: async (viewer: { actorId: string }, id: string) => ({ id, student: { id: viewer.actorId }, comments: [{ id: "c1", isPrivate: false, mine: true }], annotations: [], files: [], score: 4, submittedAt: new Date().toISOString() }),
    rubricById: async () => ({ levels: [] }),
    voiceNoteUrl: async () => "signed-audio",
  },
});
mock.module(file("../lib/files/preview-payload.ts"), {
  namedExports: { PREVIEW_URL_SECONDS: 600, buildPreviewPayload: async (input: { id: string; allowDownload: boolean; canRetry: boolean }) => (signed.push(input.id), { id: input.id, allowDownload: input.allowDownload, canRetry: input.canRetry }) },
});
mock.module(file("../lib/files/storage.ts"), { namedExports: { fileStore: () => ({ sign: async () => "signed" }) } });

let policy: typeof import("../lib/sponsor/policy");
let dashboard: typeof import("../lib/sponsor/dashboard");
let admin: typeof import("../lib/sponsor/admin");
before(async () => {
  policy = await import("../lib/sponsor/policy");
  dashboard = await import("../lib/sponsor/dashboard");
  admin = await import("../lib/sponsor/admin");
});
beforeEach(() => {
  tables.clear();
  signed.length = 0;
  adminRole = null;
  identity = null;
  table("user").push(
    { id: "khadijah", fullName: "Khadijah", email: "k@example.test", status: "ACTIVE", role: "STUDENT" },
    { id: "maryam", fullName: "Maryam", email: "m@example.test", status: "ACTIVE", role: "STUDENT" },
    { id: "bilal", fullName: "Bilal", email: "b@example.test", status: "ACTIVE", role: "STUDENT" },
  );
  table("roleGrant").push({ id: "g1", userId: "khadijah", role: "SPONSOR", revokedAt: null, grantedAt: new Date(), grantedBy: "admin" });
  table("sponsorLink").push({ id: "l1", sponsorUserId: "khadijah", studentUserId: "maryam", status: "ACTIVE", startedAt: new Date(), endedAt: null, note: null, createdBy: "admin" });
  table("lmsTaskSubmission").push({ id: "sub-m", taskId: "t1", studentId: "maryam", submittedAt: new Date() }, { id: "sub-b", taskId: "t1", studentId: "bilal", submittedAt: new Date() });
  table("lmsTaskAttachment").push(
    { id: "file-m", submissionId: "sub-m", storageKey: "k1", filename: "work.pdf", contentType: "application/pdf", sizeBytes: 10, thumbnailKey: null, previewStatus: null },
    { id: "file-b", submissionId: "sub-b", storageKey: "k2", filename: "other.pdf", contentType: "application/pdf", sizeBytes: 10, thumbnailKey: null, previewStatus: null },
  );
});

test("canViewSponsoredProgress: an ACTIVE link and the Sponsor role, nothing else", async () => {
  assert.equal(await policy.canViewSponsoredProgress("khadijah", "maryam"), true);
  assert.equal(await policy.canViewSponsoredProgress("khadijah", "bilal"), false, "a student they do not sponsor");
  assert.equal(await policy.canViewSponsoredProgress("maryam", "khadijah"), false, "the link has a direction");
  assert.equal(await policy.canViewSponsoredProgress("khadijah", "khadijah"), false);
  assert.equal(await policy.canViewSponsoredProgress(null, "maryam"), false);
  (table("sponsorLink")[0] as { status: string }).status = "ENDED";
  assert.equal(await policy.canViewSponsoredProgress("khadijah", "maryam"), false, "an ended link");
  (table("sponsorLink")[0] as { status: string }).status = "ACTIVE";
  (table("roleGrant")[0] as { revokedAt: Date | null }).revokedAt = new Date();
  assert.equal(await policy.canViewSponsoredProgress("khadijah", "maryam"), false, "a revoked role");
});

test("the dashboard lists only sponsored students, and a detail page refuses anyone else", async () => {
  const list = await dashboard.sponsoredStudents("khadijah");
  assert.deepEqual(list.map((s) => s.id), ["maryam"]);
  assert.equal(list[0].tasks.reviewed, 1);
  assert.equal(await dashboard.sponsoredStudent("khadijah", "bilal", null), null);
  assert.equal(await dashboard.sponsoredStudent("bilal", "maryam", null), null, "a non-sponsor");
  const detail = await dashboard.sponsoredStudent("khadijah", "maryam", "t1");
  assert.ok(detail?.focus, "released work opens");
  assert.equal(detail.focus.submission.comments[0].mine, false, "never shown as the sponsor's own words");
});

test("submitted files: signed only for a sponsored student's work, read-only (no download, no retry)", async () => {
  assert.deepEqual(await dashboard.sponsorFilePayload("khadijah", "file-m"), { id: "file-m", allowDownload: false, canRetry: false });
  assert.equal(await dashboard.sponsorFilePayload("khadijah", "file-b"), null);
  assert.equal(await dashboard.sponsorFilePayload(null, "file-m"), null);
  assert.deepEqual(signed, ["file-m"], "nothing was signed for the refused requests");
  assert.equal(await dashboard.sponsorVoiceNoteUrl("bilal", "c1"), null);
});

test("sponsor admin: Super Admin and Manager only; links need the role and an enrolled student; ending keeps history", async () => {
  assert.equal(await admin.sponsorAdmin(), null);
  await assert.rejects(admin.grantSponsor(null, "b@example.test"), admin.SponsorAdminError);
  adminRole = "MANAGER";
  identity = { id: "mgr", email: "mgr@example.test", fullName: "Manager" };
  const a = await admin.sponsorAdmin();
  assert.ok(a);
  await assert.rejects(admin.linkStudents(a, "bilal", ["maryam"], ""), /not a sponsor/);
  await assert.rejects(admin.grantSponsor(a, "nobody@example.test"), /No active account/);
  await admin.grantSponsor(a, "b@example.test");
  await assert.rejects(admin.linkStudents(a, "bilal", ["stranger"], ""), /enrolled/);
  assert.equal(await admin.linkStudents(a, "khadijah", ["maryam", "bilal"], "Fees 2026"), 1, "the existing link is kept, one new");
  const link = table("sponsorLink").find((l) => l.studentUserId === "bilal") as { id: string };
  await admin.endLink(a, link.id);
  assert.equal((table("sponsorLink").find((l) => l.id === link.id) as { status: string }).status, "ENDED");
  assert.equal(table("sponsorLink").length, 2, "nothing is deleted");
  await admin.revokeSponsor(a, "khadijah");
  assert.equal(await policy.canViewSponsoredProgress("khadijah", "maryam"), false);
  assert.ok(table("moderationAuditLog").length >= 4, "every change is audited");
});
