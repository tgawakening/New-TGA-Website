/** The review workflow: the real lib/classwork/review.ts on the in-memory
 * Prisma fake and in-memory buckets. The policy module is replaced by a
 * double (policy has its own test), so these tests are about what happens
 * AFTER a caller is allowed in: workflow, visibility of feedback, release
 * notifications, annotations, rubric, voice notes. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
installFakePrisma();

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
const reviewers = new Set<string>(["teacher"]);

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/classwork/policy.ts"), {
  namedExports: {
    isId: (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{1,191}$/.test(v),
    loadSubmissionRef: async (id: string) => {
      const row = table("lmsTaskSubmission").find((r) => r.id === id);
      return row ? { id: row.id, taskId: row.taskId, studentId: row.studentId } : null;
    },
    canReviewSubmission: async (who: { kind: string; actorId: string } | null) => Boolean(who && who.kind !== "student" && reviewers.has(who.actorId)),
    viewerOf: (who: unknown) => who,
    canViewSubmission: async (who: { kind: string; actorId: string } | null, ref: { studentId: string } | null) =>
      Boolean(who && ref && (who.kind === "student" ? who.actorId === ref.studentId : reviewers.has(who.actorId))),
    canReviewTask: async (who: { kind: string; actorId: string } | null) => Boolean(who && reviewers.has(who.actorId)),
  },
});

type Review = typeof import("../lib/classwork/review");
type Status = typeof import("../lib/classwork/status");
let review: Review, status: Status;
const stored = new Map<string, { body: Uint8Array; type: string }>();

const teacher = { kind: "teacher" as const, actorId: "teacher", email: "t@example.test", name: "Ustadh Kareem", cohorts: ["batch"] };
const stranger = { kind: "teacher" as const, actorId: "stranger", email: "s@example.test", name: "Other", cohorts: ["batch"] };
const amina = { kind: "student" as const, actorId: "amina", name: "Amina" };
const bilal = { kind: "student" as const, actorId: "bilal", name: "Bilal" };

before(async () => {
  const storage = await import("../lib/files/storage");
  storage.fileStorageRuntime.open = () => ({
    async get(key) { return stored.get(key)!.body; },
    async put(key, body, type) { stored.set(key, { body, type }); },
    async delete(key) { stored.delete(key); },
    async sign({ key }) { return `https://signed.example.test/${encodeURIComponent(key)}`; },
  });
  review = await import("../lib/classwork/review");
  status = await import("../lib/classwork/status");
});

function submission(id: string, studentId: string, extra: Row = {}) {
  const row: Row = {
    id, taskId: "task", studentId, answer: "My reflection", link: null, submittedAt: new Date("2026-12-01T10:00:00Z"), updatedAt: new Date(),
    status: "SUBMITTED", reviewOutcome: null, reviewedAt: null, reviewedByUserId: null, releasedAt: null, feedbackViewedAt: null,
    student: { id: studentId, fullName: studentId === "amina" ? "Amina" : "Bilal" },
    attachments: [{ id: `${id}-file`, filename: "worksheet.pdf", contentType: "application/pdf", sizeBytes: 1000, previewStatus: "READY", pageCount: 2, createdAt: new Date() }],
    _count: { attachments: 1 },
    ...extra,
  };
  table("lmsTaskSubmission").push(row);
  table("lmsTaskAttachment").push({ id: `${id}-file`, submissionId: id, storageKey: `uploads/${id}.pdf`, filename: "worksheet.pdf", contentType: "application/pdf", sizeBytes: 1000 });
  return row;
}

beforeEach(() => {
  tables.clear();
  stored.clear();
  table("lmsTask").push({ id: "task", title: "Reflection: patience in Makkah", rubricTemplateId: null });
  table("user").push({ id: "teacher", fullName: "Ustadh Kareem" });
});

test("status model: student chips, the resubmission lock, legacy rows", () => {
  assert.equal(status.studentChip(null), "not_started");
  for (const s of ["SUBMITTED", "IN_REVIEW", "REVIEWED", "RETURNED_FOR_REVISION", null]) assert.equal(status.studentChip({ status: s, reviewOutcome: "COMPLETE" }), "submitted", "nothing shows before release");
  assert.equal(status.studentChip({ status: "RELEASED", reviewOutcome: "COMPLETE" }), "reviewed");
  assert.equal(status.studentChip({ status: "RELEASED", reviewOutcome: "REVISE" }), "needs_another_try");
  assert.equal(status.studentMaySubmit(null), true);
  assert.equal(status.studentMaySubmit({ status: null, reviewOutcome: null }), true, "a pre-Phase 3 row reads as SUBMITTED");
  assert.equal(status.studentMaySubmit({ status: "IN_REVIEW", reviewOutcome: null }), false);
  assert.equal(status.studentMaySubmit({ status: "RELEASED", reviewOutcome: "COMPLETE" }), false);
  assert.equal(status.studentMaySubmit({ status: "RELEASED", reviewOutcome: "REVISE" }), true);
});

test("workflow: SUBMITTED -> IN_REVIEW -> REVIEWED / RETURNED_FOR_REVISION, guarded by current status", async () => {
  const row = submission("s1", "amina");
  await review.startReviewIfNew(teacher, "s1");
  assert.equal(row.status, "IN_REVIEW");
  assert.equal(await review.setReviewState(teacher, "s1", "revise"), "RETURNED_FOR_REVISION");
  assert.equal(row.reviewOutcome, "REVISE");
  assert.equal(await review.setReviewState(teacher, "s1", "complete"), "REVIEWED");
  assert.equal(row.reviewOutcome, "COMPLETE");
  await assert.rejects(review.setReviewState(teacher, "s1", "start"), /not available/);
  await assert.rejects(review.setReviewState(stranger, "s1", "complete"), /not available/, "only a reviewer of this submission");
  const legacy = submission("s0", "bilal", { status: null });
  await review.setReviewState(teacher, "s0", "start");
  assert.equal(legacy.status, "IN_REVIEW", "a pre-Phase 3 submission enters the workflow");
});

test("feedback stays hidden from the student until released; private notes never show", async () => {
  submission("s1", "amina");
  await review.addComment(teacher, "s1", { body: "Lovely work, look again at paragraph two." });
  await review.addComment(teacher, "s1", { body: "Staff only: check handwriting support.", isPrivate: true });
  await review.addAnnotation(teacher, "s1", { fileId: "s1-file", page: 1, type: "pin", x: 0.4, y: 0.3, body: "Good point here" });
  await review.scoreSubmission(teacher, "s1", 3);
  await review.setReviewState(teacher, "s1", "complete");

  let seen = await review.loadSubmission(amina, "s1");
  assert.equal(seen?.comments.length, 0);
  assert.equal(seen?.annotations.length, 0);
  assert.equal(seen?.score, null);
  assert.equal(seen?.outcome, null);

  const staff = await review.loadSubmission(teacher, "s1");
  assert.equal(staff?.comments.length, 2);
  assert.equal(staff?.annotations.length, 1);
  assert.equal(staff?.score, 3);

  await review.releaseSubmissions(teacher, ["s1"]);
  seen = await review.loadSubmission(amina, "s1");
  assert.deepEqual(seen?.comments.map((c) => c.body), ["Lovely work, look again at paragraph two."]);
  assert.equal(seen?.annotations.length, 1);
  assert.equal(seen?.score, 3);
  assert.equal(seen?.outcome, "COMPLETE");
  assert.equal(await review.loadSubmission(bilal, "s1"), null, "another student never sees it");
});

test("'Return to students' releases only decided work and sends one notification per student", async () => {
  table("lmsTask").push({ id: "task2", title: "Map the hijrah", rubricTemplateId: null });
  submission("a1", "amina", { status: "REVIEWED", reviewOutcome: "COMPLETE" });
  submission("a2", "amina", { taskId: "task2", status: "RETURNED_FOR_REVISION", reviewOutcome: "REVISE" });
  submission("b1", "bilal", { status: "IN_REVIEW" });
  const result = await review.releaseSubmissions(teacher, ["a1", "a2", "b1"]);
  assert.deepEqual(result, { released: 2, notified: 1 });
  const notices = table("lmsNotification");
  assert.equal(notices.length, 1, "one notice for Amina covering both tasks, none for undecided work");
  assert.equal(notices[0].userId, "amina");
  assert.equal(notices[0].type, "FEEDBACK");
  assert.match(String(notices[0].title), /returned 2 pieces of work/);
  assert.equal(table("lmsTaskSubmission").find((r) => r.id === "b1")?.status, "IN_REVIEW");
  const again = await review.releaseSubmissions(teacher, ["a1", "a2"]);
  assert.deepEqual(again, { released: 0, notified: 0 }, "releasing twice does nothing");
});

test("feedbackViewedAt is recorded when the student opens released feedback", async () => {
  const row = submission("s1", "amina", { status: "RELEASED", reviewOutcome: "COMPLETE", releasedAt: new Date(Date.now() - 60_000) });
  await review.markFeedbackViewed(teacher, "s1");
  assert.equal(row.feedbackViewedAt, null, "a teacher opening it does not count");
  await review.markFeedbackViewed(amina, "s1");
  assert.ok((row.feedbackViewedAt as unknown) instanceof Date);
});

test("annotations: normalised 0..1, only on this submission's files, removable until released", async () => {
  submission("s1", "amina");
  submission("s2", "bilal");
  await assert.rejects(review.addAnnotation(teacher, "s1", { fileId: "s1-file", page: 1, type: "highlight", x: 0.2, y: 1.4, w: 0.1, h: 0.1 }));
  await assert.rejects(review.addAnnotation(teacher, "s1", { fileId: "s2-file", page: 1, type: "pin", x: 0.1, y: 0.1, body: "x" }), /not part of this submission/);
  await assert.rejects(review.addAnnotation(teacher, "s1", { fileId: "s1-file", page: 1, type: "pen", x: 0.1, y: 0.1 }), /path/);
  const pen = await review.addAnnotation(teacher, "s1", { fileId: "s1-file", page: 2, type: "pen", x: 0.1, y: 0.1, path: [[0.1, 0.1], [0.2, 0.25], [0.3, 0.2]], color: "rose" });
  assert.deepEqual(pen.path, [[0.1, 0.1], [0.2, 0.25], [0.3, 0.2]]);
  await review.deleteAnnotation(teacher, pen.id);
  assert.equal(table("submissionAnnotation").length, 0);
  const kept = await review.addAnnotation(teacher, "s1", { fileId: "s1-file", page: 1, type: "highlight", x: 0.2, y: 0.2, w: 0.5, h: 0.05 });
  await review.setReviewState(teacher, "s1", "complete");
  await review.releaseSubmissions(teacher, ["s1"]);
  await assert.rejects(review.deleteAnnotation(teacher, kept.id), /already been returned/);
});

test("students may reply in their own thread; rubric levels are validated", async () => {
  submission("s1", "amina");
  await review.addComment(amina, "s1", { body: "Thank you! I fixed it." });
  await assert.rejects(review.addComment(bilal, "s1", { body: "hi" }), /not available/);
  const staff = await review.loadSubmission(teacher, "s1");
  assert.equal(staff?.comments[0].authorRole, "STUDENT");
  await assert.rejects(review.scoreSubmission(teacher, "s1", 7), /rubric levels/);
  await assert.rejects(review.scoreSubmission(amina as never, "s1", 2), /not available/);
});

test("voice notes: real audio containers only, up to 60 s, stored privately, played via a signed link", async () => {
  submission("s1", "amina");
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
  await assert.rejects(review.addVoiceNote(teacher, "s1", new Uint8Array([0x3c, 0x68, 0x74, 0x6d]), 5000), /format/);
  await assert.rejects(review.addVoiceNote(teacher, "s1", webm, 75_000), /60 seconds/);
  const note = await review.addVoiceNote(teacher, "s1", webm, 12_400);
  const [key] = [...stored.keys()];
  assert.match(key, /^voice-notes\/s1\/[0-9a-f-]+\.webm$/);
  assert.equal(stored.get(key)?.type, "audio/webm");
  assert.equal(await review.voiceNoteUrl(amina, note.id), null, "not before release");
  assert.match((await review.voiceNoteUrl(teacher, note.id)) ?? "", /^https:\/\/signed/);
  await review.setReviewState(teacher, "s1", "complete");
  await review.releaseSubmissions(teacher, ["s1"]);
  assert.match((await review.voiceNoteUrl(amina, note.id)) ?? "", /^https:\/\/signed/);
  assert.equal(await review.voiceNoteUrl(bilal, note.id), null);
});

test("comment bank: shared defaults plus the reviewer's own saved comments", async () => {
  await review.saveToBank(teacher, "Super effort this week!");
  const bank = await review.commentBank(teacher);
  assert.equal(bank[0].body, "Super effort this week!");
  assert.ok(bank.length > 3);
  assert.equal((await review.commentBank(stranger)).some((c) => c.body === "Super effort this week!"), false, "one teacher's saved comments are their own");
});
