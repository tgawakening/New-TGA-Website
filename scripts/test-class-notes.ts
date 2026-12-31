/** Student class notes: the real lib/notes policy and data modules over the
 * in-memory Prisma, with only the existing rules they compose (identity,
 * staff role, paid + active cohort, teacher cohorts) and storage replaced. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
installFakePrisma();

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
let adminRole: "SUPER_ADMIN" | "MANAGER" | null = null;
let identity: { id: string; email: string; fullName: string } | null = null;
let teacherCohorts: string[] = [];
/** sirahStudentCohortAccess double: paid + active students and their cohort. */
const cohortOf: Record<string, string> = { amina: "batch", bilal: "batch", omar: "other-batch" };
const signed: string[] = [];
const deleted: string[] = [];

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/lms/task-admin-access.ts"), { namedExports: { taskAdminRole: async () => adminRole } });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => identity } });
mock.module(file("../lib/lms/student-progress.ts"), { namedExports: { teacherProgressCohorts: async () => teacherCohorts, teacherMayReadSubmission: async () => false } });
mock.module(file("../lib/lms/tasks.ts"), { namedExports: { studentTaskDetail: async () => null } });
mock.module(file("../lib/lms/schedule.ts"), { namedExports: { lmsSessionsAvailable: async () => true } });
mock.module(file("../lib/lms/access.ts"), {
  namedExports: {
    sirahStudentCohortAccess: async (userId: string) => (cohortOf[userId] ? { allowed: true, cohortId: cohortOf[userId] } : { allowed: false, cohortId: null }),
    isAssignedHost: (who: { email: string } | null, host: { email: string; active: boolean }) => Boolean(who && host.active && who.email.trim().toLowerCase() === host.email.trim().toLowerCase()),
  },
});
mock.module(file("../lib/files/preview-payload.ts"), {
  namedExports: {
    PREVIEW_URL_SECONDS: 600,
    buildPreviewPayload: async (input: { id: string; file: { key: string } }) => {
      signed.push(input.file.key);
      return { id: input.id, url: `signed:${input.file.key}` };
    },
  },
});
mock.module(file("../lib/files/storage.ts"), { namedExports: { fileStore: () => ({ sign: async ({ key }: { key: string }) => (signed.push(key), `signed:${key}`) }) } });
mock.module(file("../lib/files/preview-pipeline.ts"), { namedExports: { retryTargetPreview: async () => true, removeTargetPreviewObjects: async () => undefined } });
mock.module(file("../lib/sirah/direct-upload.ts"), { namedExports: { deletePrivateAttachment: async (key: string) => void deleted.push(key) } });

let policy: typeof import("../lib/notes/policy");
let notes: typeof import("../lib/notes/notes");
let classwork: typeof import("../lib/classwork/policy");
before(async () => {
  policy = await import("../lib/notes/policy");
  notes = await import("../lib/notes/notes");
  classwork = await import("../lib/classwork/policy");
});

const upload = (name: string) => ({ key: `uploads/${name}`, filename: `${name}.pdf`, type: "application/pdf", size: 1000 });
const asStudent = (id: string) => (identity = { id, email: `${id}@example.test`, fullName: id[0].toUpperCase() + id.slice(1) });
const asTeacher = async (email: string, cohorts: string[]) => {
  adminRole = null;
  identity = { id: `user-${email}`, email, fullName: email };
  teacherCohorts = cohorts;
  return classwork.currentReviewer();
};
const asStaff = async () => {
  adminRole = "MANAGER";
  identity = { id: "mgr", email: "m@example.test", fullName: "Manager" };
  return classwork.currentReviewer();
};

beforeEach(() => {
  tables.clear();
  adminRole = null;
  identity = null;
  teacherCohorts = [];
  signed.length = 0;
  deleted.length = 0;
  table("zoomHost").push({ id: "host-k", email: "kareem@example.test", active: true }, { id: "host-s", email: "sara@example.test", active: true });
  table("lmsSession").push(
    { id: "s1", cohortId: "batch", zoomHostId: "host-k", status: "SCHEDULED", title: "Makkah", startsAt: new Date("2026-12-01T16:00:00Z") },
    { id: "s2", cohortId: "batch", zoomHostId: "host-s", status: "SCHEDULED", title: "Madinah", startsAt: new Date("2026-12-02T16:00:00Z") },
    { id: "s-off", cohortId: "batch", zoomHostId: "host-k", status: "CANCELLED", title: "Cancelled", startsAt: new Date("2026-12-03T16:00:00Z") },
    { id: "s-other", cohortId: "other-batch", zoomHostId: "host-k", status: "SCHEDULED", title: "Other", startsAt: new Date("2026-12-04T16:00:00Z") },
  );
  table("user").push(
    { id: "amina", email: "amina@example.test", fullName: "Amina" },
    { id: "bilal", email: "bilal@example.test", fullName: "Bilal" },
    { id: "omar", email: "omar@example.test", fullName: "Omar" },
    { id: "user-kareem@example.test", email: "kareem@example.test", fullName: "Ustadh Kareem" },
  );
});

test("a student may keep notes only for a non-cancelled class of their own paid + active cohort", async () => {
  assert.deepEqual(await policy.studentNoteSession("amina", "s1"), { sessionId: "s1", cohortId: "batch" });
  assert.equal(await policy.studentNoteSession("amina", "s-other"), null, "another cohort's class");
  assert.equal(await policy.studentNoteSession("amina", "s-off"), null, "a cancelled class");
  assert.equal(await policy.studentNoteSession("unpaid", "s1"), null, "not paid + active");
  assert.equal(await policy.studentNoteSession("amina", "../s1"), null, "not an id");
  await assert.rejects(notes.saveStudentNote("amina", "s-other", { body: "x", add: [], remove: [] }), /not available/);
});

test("one note per student per class: saving again updates the same row", async () => {
  const first = await notes.saveStudentNote("amina", "s1", { body: "  Hijrah \r\n dates  ", add: [upload("a1")], remove: [] });
  const second = await notes.saveStudentNote("amina", "s1", { body: "Updated", add: [upload("a2")], remove: [] });
  assert.equal(first.noteId, second.noteId);
  assert.equal(table("classNote").length, 1);
  const note = await notes.studentNote("amina", "s1");
  assert.equal(note?.body, "Updated");
  assert.deepEqual(note?.files.map((f) => f.fileName), ["a1.pdf", "a2.pdf"]);
  assert.equal(table("classNoteFile").every((f) => f.previewStatus === "PENDING"), true, "new files are queued for preview");
});

test("files only, text only, removal and the 10-file limit", async () => {
  const saved = await notes.saveStudentNote("bilal", "s1", { body: "", add: [upload("b1"), upload("b2")], remove: [] });
  assert.ok(saved.noteId, "a note may be files only");
  const [b1] = saved.addedIds;
  const removed = await notes.saveStudentNote("bilal", "s1", { body: "", add: [], remove: [b1] });
  assert.deepEqual(removed.removed.map((f) => f.fileKey), ["uploads/b1"]);
  await assert.rejects(notes.saveStudentNote("bilal", "s1", { body: "", add: Array.from({ length: 10 }, (_, i) => upload(`x${i}`)), remove: [] }), /up to 10 files/);
  await assert.rejects(notes.saveStudentNote("bilal", "s1", { body: "x".repeat(20_001), add: [], remove: [] }), /up to 20,000 characters/);
  // Removing the last file with no text clears the note.
  const last = table("classNoteFile").find((f) => f.fileKey === "uploads/b2")!.id as string;
  const cleared = await notes.saveStudentNote("bilal", "s1", { body: "", add: [], remove: [last] });
  assert.equal(cleared.noteId, null);
  assert.equal(await notes.studentNote("bilal", "s1"), null);
});

test("a student can never touch or read another student's note or files", async () => {
  const amina = await notes.saveStudentNote("amina", "s1", { body: "Mine", add: [upload("am")], remove: [] });
  const fileId = amina.addedIds[0];
  // Bilal tries to remove Amina's file through his own save: ignored.
  await notes.saveStudentNote("bilal", "s1", { body: "His", add: [], remove: [fileId] });
  assert.ok(table("classNoteFile").some((f) => f.id === fileId), "Amina's file is untouched");
  assert.equal((await notes.studentNote("bilal", "s1"))?.body, "His");

  asStudent("bilal");
  assert.equal(await policy.noteFileAccess(fileId), null, "same cohort, same class, not the owner");
  assert.equal(await notes.noteFilePayload(fileId), null);
  assert.equal(await notes.noteFileThumbnail(fileId), null);
  assert.equal(await notes.retryNoteFile(fileId), false);
  assert.deepEqual(signed, [], "nothing was signed for a refused caller");

  asStudent("amina");
  assert.equal((await policy.noteFileAccess(fileId))?.role, "owner");
  assert.deepEqual(await notes.noteFilePayload(fileId), { id: fileId, url: "signed:uploads/am" });

  identity = null;
  assert.equal(await notes.noteFilePayload(fileId), null, "signed out");
});

test("the class's teacher reads its notes; another teacher and other classes stay hidden", async () => {
  const s1 = await notes.saveStudentNote("amina", "s1", { body: "One", add: [upload("t1")], remove: [] });
  await notes.saveStudentNote("amina", "s2", { body: "Two", add: [], remove: [] });
  await notes.saveStudentNote("bilal", "s1", { body: "Bilal one", add: [], remove: [] });
  const fileId = s1.addedIds[0];

  const kareem = await asTeacher("kareem@example.test", ["batch"]);
  assert.equal(await policy.reviewerMayReadSession(kareem, "s1"), true);
  assert.equal(await policy.reviewerMayReadSession(kareem, "s2"), false, "Sara's class");
  assert.equal(await policy.reviewerMayReadSession(kareem, "s-other"), false, "hosts it, but does not teach that cohort");
  assert.equal((await policy.noteFileAccess(fileId))?.role, "reviewer");
  const index = await notes.notesIndex(kareem!);
  assert.deepEqual(index.sessions.map((s) => [s.id, s.notes, s.files]), [["s1", 2, 1]]);
  const one = await notes.sessionNotes(kareem!, "s1", "bilal");
  assert.deepEqual(one?.notes.map((n) => n.studentName), ["Bilal"]);
  assert.deepEqual(one?.students.map((s) => s.name), ["Amina", "Bilal"]);
  assert.equal(await notes.sessionNotes(kareem!, "s2"), null);

  const sara = await asTeacher("sara@example.test", ["batch"]);
  assert.equal(await policy.noteFileAccess(fileId), null, "another teacher of the same cohort");
  assert.deepEqual((await notes.notesIndex(sara!)).sessions.map((s) => s.id), ["s2"]);

  const nobody = await asTeacher("nobody@example.test", []);
  assert.equal(nobody, null, "teaches nothing: not a reviewer");
});

test("staff read every class's notes and can filter by student", async () => {
  await notes.saveStudentNote("amina", "s1", { body: "One", add: [], remove: [] });
  await notes.saveStudentNote("bilal", "s2", { body: "Two", add: [], remove: [] });
  await notes.saveStudentNote("omar", "s-other", { body: "Three", add: [], remove: [] });
  const staff = await asStaff();
  assert.equal(staff?.kind, "staff");
  const all = await notes.notesIndex(staff!);
  assert.deepEqual(all.sessions.map((s) => s.id).sort(), ["s-other", "s1", "s2"]);
  assert.deepEqual(all.cohorts, ["batch", "other-batch"]);
  assert.deepEqual((await notes.notesIndex(staff!, { student: "bilal" })).sessions.map((s) => s.id), ["s2"]);
  assert.deepEqual((await notes.notesIndex(staff!, { cohort: "other-batch" })).students.map((s) => s.name), ["Omar"]);
  assert.equal(all.sessions.find((s) => s.id === "s1")?.teacher, "Ustadh Kareem");
});

test("a save started from an older version never overwrites a newer saved note", async () => {
  await notes.saveStudentNote("amina", "s1", { body: "First", base: "", add: [], remove: [] });
  const base = (await notes.studentNote("amina", "s1"))!.updatedAt;
  await notes.saveStudentNote("amina", "s1", { body: "Second", base, add: [], remove: [] });
  // The fake clock may not have moved between two saves; make the newer version distinct.
  table("classNote")[0].updatedAt = new Date(Date.parse(base) + 5000);
  for (const stale of [base, ""]) await assert.rejects(notes.saveStudentNote("amina", "s1", { body: "Old draft", base: stale, add: [upload("x")], remove: [] }), /another tab or device/);
  assert.equal((await notes.studentNote("amina", "s1"))?.body, "Second");
  assert.equal(table("classNoteFile").length, 0);
  const current = (await notes.studentNote("amina", "s1"))!.updatedAt;
  await notes.saveStudentNote("amina", "s1", { body: "Third", base: current, add: [], remove: [] });
  assert.equal((await notes.studentNote("amina", "s1"))?.body, "Third");
});
