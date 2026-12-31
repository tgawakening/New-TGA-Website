/** Student class notes: the real lib/notes policy and data modules over the
 * in-memory Prisma, with only the existing rules they compose (identity,
 * staff role, paid + active cohort, teacher cohorts) and storage replaced. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
installFakePrisma();
import { docFromText, MAX_NOTE_TEXT, noteText } from "../lib/notes/doc";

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
mock.module(file("../lib/lms/content.ts"), { namedExports: { lmsContentAvailable: async () => true } });
mock.module(file("../lib/lms/external-recordings.ts"), { namedExports: { studentStandaloneRecordings: async (userId: string) => (cohortOf[userId] ? [{ id: "rec1", title: "Welcome talk", createdAt: new Date("2026-11-01T10:00:00Z") }] : []) } });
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

/** Save text over whatever is saved now, and files, as the panel does. */
const save = async (userId: string, sessionId: string, input: { body: string; add?: ReturnType<typeof upload>[]; remove?: string[] }) => {
  const base = table("classNote").find((n) => n.sessionId === sessionId && n.studentUserId === userId)?.updatedAt as Date | undefined;
  await notes.saveNoteDoc(userId, sessionId, { base: base?.toISOString() ?? "", doc: docFromText(input.body) });
  return notes.saveNoteFiles(userId, sessionId, { add: input.add ?? [], remove: input.remove ?? [] });
};
const textOf = async (userId: string, sessionId: string) => { const note = await notes.studentNote(userId, sessionId); return note && noteText(note.doc); };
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
  await assert.rejects(notes.saveNoteDoc("amina", "s-other", { base: "", doc: docFromText("x") }), /not available/);
  await assert.rejects(notes.saveNoteFiles("amina", "s-other", { add: [upload("x")], remove: [] }), /not available/);
  assert.equal(table("classNote").length, 0);
});

test("one note per student per class: formatting is kept, and the plain text beside it", async () => {
  const rich = { type: "doc", content: [{ type: "paragraph", content: [{ type: "timestamp", attrs: { seconds: 75 } }, { type: "text", text: " Hijrah", marks: [{ type: "bold" }, { type: "script" }] }] }] };
  const first = await notes.saveNoteDoc("amina", "s1", { base: "", doc: rich });
  await notes.saveNoteFiles("amina", "s1", { add: [upload("a1")], remove: [] });
  assert.equal((await notes.studentNote("amina", "s1"))?.updatedAt, first, "files do not change the text's version");
  assert.equal(table("classNote")[0].body, "[1:15] Hijrah");
  assert.deepEqual((await notes.studentNote("amina", "s1"))?.doc.content, [{ type: "paragraph", content: [{ type: "timestamp", attrs: { seconds: 75 } }, { type: "text", text: " Hijrah", marks: [{ type: "bold" }] }] }]);
  await save("amina", "s1", { body: "Updated", add: [upload("a2")] });
  assert.equal(table("classNote").length, 1);
  assert.equal(await textOf("amina", "s1"), "Updated");
  assert.deepEqual((await notes.studentNote("amina", "s1"))?.files.map((f) => f.fileName), ["a1.pdf", "a2.pdf"]);
  assert.equal(table("classNoteFile").every((f) => f.previewStatus === "PENDING"), true, "new files are queued for preview");
});

test("a note from before formatting still shows, line for line, and stored content is never trusted", async () => {
  table("classNote").push({ id: "old", sessionId: "s1", studentUserId: "amina", body: "Line one\n\n• line two", content: null, createdAt: new Date(), updatedAt: new Date("2026-12-01T10:00:00Z") });
  assert.equal(await textOf("amina", "s1"), "Line one\n\n• line two");
  table("classNote")[0].content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Other" }] }] };
  assert.equal(await textOf("amina", "s1"), "Line one\n\n• line two", "text written without its formatting wins");
  table("classNote")[0].body = "Hi";
  table("classNote")[0].content = { content: [{ type: "paragraph", content: [{ type: "text", text: "Hi", marks: [{ type: "link", attrs: { href: "javascript:1" } }] }] }] };
  assert.deepEqual((await notes.studentNote("amina", "s1"))?.doc.content, [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }]);
});

test("files only, text only, removal and the limits", async () => {
  const saved = await save("bilal", "s1", { body: "", add: [upload("b1"), upload("b2")] });
  assert.equal(await textOf("bilal", "s1"), "", "a note may be files only");
  const [b1] = saved.addedIds;
  const removed = await save("bilal", "s1", { body: "", remove: [b1] });
  assert.deepEqual(removed.removed.map((f) => f.fileKey), ["uploads/b1"]);
  await assert.rejects(save("bilal", "s1", { body: "", add: Array.from({ length: 10 }, (_, i) => upload(`x${i}`)) }), /up to 10 files/);
  await assert.rejects(save("bilal", "s1", { body: "x".repeat(MAX_NOTE_TEXT + 1) }), /too long/);
  // Clearing the text keeps a note with files; removing the last file with no text clears it.
  await save("bilal", "s1", { body: "Text" });
  await save("bilal", "s1", { body: "" });
  assert.equal(table("classNote").length, 1);
  await save("bilal", "s1", { body: "", remove: [table("classNoteFile").find((f) => f.fileKey === "uploads/b2")!.id as string] });
  assert.equal(await notes.studentNote("bilal", "s1"), null);
});

test("a student can never touch or read another student's note or files", async () => {
  const amina = await save("amina", "s1", { body: "Mine", add: [upload("am")] });
  const fileId = amina.addedIds[0];
  // Bilal tries to remove Amina's file through his own save: ignored.
  await save("bilal", "s1", { body: "His", remove: [fileId] });
  assert.ok(table("classNoteFile").some((f) => f.id === fileId), "Amina's file is untouched");
  assert.equal(await textOf("bilal", "s1"), "His");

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
  const s1 = await save("amina", "s1", { body: "One", add: [upload("t1")] });
  await save("amina", "s2", { body: "Two" });
  await save("bilal", "s1", { body: "Bilal one" });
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
  await save("amina", "s1", { body: "One" });
  await save("bilal", "s2", { body: "Two" });
  await save("omar", "s-other", { body: "Three" });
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
  const put = (text: string, base: string) => notes.saveNoteDoc("amina", "s1", { base, doc: docFromText(text) });
  const first = (await put("First", ""))!;
  const second = (await put("Second", first))!;
  assert.ok(second > first, "every version is later than the one before, even within a millisecond");
  for (const stale of [first, "", "nonsense"]) await assert.rejects(put("Old draft", stale), notes.NoteConflictError);
  for (const stale of [first, ""]) await assert.rejects(put("", stale), notes.NoteConflictError, "nor does an emptied one delete it");
  assert.equal(await textOf("amina", "s1"), "Second");
  assert.equal(await put("Second", second), second, "the same text is not a new version");
  await put("Third", second);
  assert.equal(await textOf("amina", "s1"), "Third");
});

test("My notes: the student's own, with the right page for each, and nothing they cannot open", async () => {
  await save("amina", "s1", { body: "Makkah notes", add: [upload("a")] });
  await save("amina", "rec1", { body: "Welcome notes" });
  await save("bilal", "s2", { body: "Bilal's" });
  table("classNote").push({ id: "gone", sessionId: "s-off", studentUserId: "amina", body: "Cancelled class", updatedAt: new Date() }, { id: "far", sessionId: "s-other", studentUserId: "amina", body: "Another cohort", updatedAt: new Date() });
  const mine = await notes.myNotes("amina");
  assert.deepEqual(mine.map((n) => [n.title, n.href, n.text, n.files]).sort(), [["Makkah", "/classes/s1?notes=open", "Makkah notes", 1], ["Welcome talk", "/classes/recordings/rec1?notes=open", "Welcome notes", 0]]);
  assert.deepEqual(await notes.myNotes("unpaid"), []);
});

test("teachers read the formatting and times", async () => {
  await notes.saveNoteDoc("amina", "s1", { base: "", doc: { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Boycott" }] }, { type: "paragraph", content: [{ type: "timestamp", attrs: { seconds: 60 } }] }] } });
  const staff = await asStaff();
  assert.deepEqual((await notes.sessionNotes(staff!, "s1"))?.notes[0].doc.content, [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Boycott" }] }, { type: "paragraph", content: [{ type: "timestamp", attrs: { seconds: 60 } }] }]);
});
