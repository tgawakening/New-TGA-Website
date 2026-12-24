/** Teaching tools: the custom rubric editor (lib/classwork/rubrics) and the
 * annotated-PDF export (lib/files/annotated-pdf + lib/classwork/marked-copy).
 * The real modules run on the in-memory Prisma fake and in-memory buckets; the
 * policy module is a double (it has its own test), with the same shape as in
 * test-classwork-review. pdf.js (the viewer's own engine) is used to check
 * where marks land and what text the marked copy contains. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { PDFDocument, degrees, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
installFakePrisma();

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
const reviewers = new Set<string>(["teacher", "manager"]);
/** Tasks the teacher hosts (a session task); "standalone" has no session. */
const hosted = new Set<string>(["task"]);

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
    canReviewTask: async (who: { kind: string; actorId: string } | null, taskId: string) =>
      Boolean(who && reviewers.has(who.actorId) && (who.kind === "staff" || hosted.has(taskId) || taskId === "standalone")),
    taskSessionId: async (taskId: string) => (taskId === "standalone" ? null : `session-${taskId}`),
  },
});

type Rubrics = typeof import("../lib/classwork/rubrics");
type Review = typeof import("../lib/classwork/review");
type Marked = typeof import("../lib/classwork/marked-copy");
type Render = typeof import("../lib/files/annotated-pdf");
let rubrics: Rubrics, review: Review, marked: Marked, render: Render;
const stored = new Map<string, Uint8Array>();
const reads: string[] = [];

const teacher = { kind: "teacher" as const, actorId: "teacher", email: "t@example.test", name: "Ustadh Kareem", cohorts: ["batch"] };
const other = { kind: "teacher" as const, actorId: "other", email: "o@example.test", name: "Other teacher", cohorts: ["batch"] };
const manager = { kind: "staff" as const, role: "MANAGER" as const, actorId: "manager", name: "Manager", scope: { students: null, self: { id: "manager" } } };
const amina = { kind: "student" as const, actorId: "amina", name: "Amina" };
const bilal = { kind: "student" as const, actorId: "bilal", name: "Bilal" };

const levels = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Level ${i + 1}`, descriptor: `What level ${i + 1} work shows.` }));

before(async () => {
  const storage = await import("../lib/files/storage");
  storage.fileStorageRuntime.open = () => ({
    async get(key) {
      reads.push(key);
      const body = stored.get(key);
      if (!body) throw new Error("missing");
      return body;
    },
    async put(key, body) { stored.set(key, body); },
    async delete(key) { stored.delete(key); },
    async sign({ key }) { return `https://signed.example.test/${encodeURIComponent(key)}`; },
  });
  rubrics = await import("../lib/classwork/rubrics");
  review = await import("../lib/classwork/review");
  marked = await import("../lib/classwork/marked-copy");
  render = await import("../lib/files/annotated-pdf");
});

beforeEach(() => {
  tables.clear();
  stored.clear();
  reads.length = 0;
  const taskRow = { body: "", type: null, dueAt: null, sessionId: null, session: null, recording: null, rubricTemplateId: null };
  table("lmsTask").push({ ...taskRow, id: "task", title: "Map the boycott years" });
  table("lmsTask").push({ ...taskRow, id: "standalone", title: "Recording reflection" });
});

function submission(id: string, studentId: string, extra: Row = {}, attachment: Row = {}) {
  const fileRow = { id: `${id}-file`, submissionId: id, storageKey: `uploads/${id}.pdf`, filename: "worksheet.pdf", contentType: "application/pdf", sizeBytes: 1000, previewStatus: "READY", previewKey: null, pageCount: 1, createdAt: new Date(), ...attachment };
  table("lmsTaskSubmission").push({
    id, taskId: "task", studentId, answer: "", link: null, submittedAt: new Date("2026-12-01T10:00:00Z"), updatedAt: new Date(),
    status: "IN_REVIEW", reviewOutcome: null, reviewedAt: null, reviewedByUserId: null, releasedAt: null, feedbackViewedAt: null,
    student: { id: studentId, fullName: studentId === "amina" ? "Amina Yusuf" : "Bilal" },
    attachments: [fileRow],
    ...extra,
  });
  table("lmsTaskAttachment").push(fileRow);
}

/* ---------- Part A: the rubric library ---------- */

test("rubric library: any reviewer creates; only the author or staff edit or archive; students never", async () => {
  assert.equal(await rubrics.listRubrics(null), null);
  const { id } = await rubrics.saveRubric(teacher, null, { name: "  Written reflection ", levels: levels(3) });
  const row = table("rubricTemplate").find((r) => r.id === id)!;
  assert.equal(row.scope, "GLOBAL");
  assert.equal(row.name, "Written reflection");
  assert.deepEqual((row.levels as { level: number }[]).map((l) => l.level), [1, 2, 3]);
  assert.equal(row.createdByUserId, "teacher");

  const list = (await rubrics.listRubrics(other))!;
  assert.equal(list[0].builtIn, true, "built-in default listed first");
  assert.equal(list.find((r) => r.id === id)?.canEdit, false);
  await assert.rejects(rubrics.saveRubric(other, id, { name: "Hijacked", levels: levels(3) }), /Only the teacher who made/);
  await assert.rejects(rubrics.archiveRubric(other, id), /Only the teacher who made/);
  await rubrics.saveRubric(manager, id, { name: "Reflection (edited)", levels: levels(3) });
  assert.equal(table("rubricTemplate").find((r) => r.id === id)!.name, "Reflection (edited)");
  await assert.rejects(rubrics.saveRubric(null, null, { name: "x", levels: levels(3) }), /Sign in/);
});

test("rubric input: 2 to 5 levels, every level named and described", async () => {
  await assert.rejects(rubrics.saveRubric(teacher, null, { name: "Too few", levels: levels(1) }), /at least 2/);
  await assert.rejects(rubrics.saveRubric(teacher, null, { name: "Too many", levels: levels(6) }), /up to 5/);
  await assert.rejects(rubrics.saveRubric(teacher, null, { name: "Blank", levels: [{ label: "A", descriptor: " " }, { label: "B", descriptor: "ok" }] }), /descriptor/);
  await assert.rejects(rubrics.saveRubric(teacher, null, { name: "", levels: levels(2) }), /name/);
  await assert.rejects(rubrics.saveRubric(teacher, "../etc", { name: "x", levels: levels(2) }), /not available/);
  const five = await rubrics.saveRubric(teacher, null, { name: "Five", levels: levels(5) });
  assert.ok(five.id);
});

test("once scored, a rubric's number of levels is locked, but its wording can still change", async () => {
  const { id } = await rubrics.saveRubric(teacher, null, { name: "Scored", levels: levels(4) });
  table("rubricScore").push({ id: "sc", submissionId: "x", rubricTemplateId: id, level: 2, scoredByUserId: "teacher", createdAt: new Date() });
  await assert.rejects(rubrics.saveRubric(teacher, id, { name: "Scored", levels: levels(3) }), /number of levels is fixed/);
  await rubrics.saveRubric(teacher, id, { name: "Scored", levels: levels(4).map((l) => ({ ...l, descriptor: `${l.descriptor} Clearer.` })) });
  assert.match((table("rubricTemplate").find((r) => r.id === id)!.levels as { descriptor: string }[])[0].descriptor, /Clearer/);
});

test("a task uses its chosen rubric, else the built-in default; a library template is never picked up implicitly", async () => {
  const { id } = await rubrics.saveRubric(teacher, null, { name: "Library only", levels: levels(3) });
  const fallback = await review.rubricFor("task");
  assert.equal(fallback.templateId, null, "a GLOBAL template must not silently become every task's rubric");
  assert.equal(fallback.levels.length, 4);

  const chosen = await rubrics.setTaskRubric(teacher, "task", id);
  assert.equal(chosen.templateId, id);
  assert.equal(table("lmsTask").find((t) => t.id === "task")!.rubricTemplateId, id);
  assert.equal((await review.rubricFor("task")).levels.length, 3);

  // Back to the built-in default.
  const reset = await rubrics.setTaskRubric(teacher, "task", "built-in");
  assert.equal(reset.templateId, null);
  assert.equal(table("lmsTask").find((t) => t.id === "task")!.rubricTemplateId, null);

  // Archiving a template sends its tasks back to the default.
  await rubrics.setTaskRubric(teacher, "task", id);
  await rubrics.archiveRubric(teacher, id);
  assert.equal((await review.rubricFor("task")).templateId, null);
  await assert.rejects(rubrics.setTaskRubric(teacher, "task", id), /not available/);
});

test("who may choose a task's rubric: staff anywhere; a teacher only on a class they host", async () => {
  const { id } = await rubrics.saveRubric(teacher, null, { name: "R", levels: levels(3) });
  await assert.rejects(rubrics.setTaskRubric(other, "task", id), /cannot change the rubric/);
  await assert.rejects(rubrics.setTaskRubric(teacher, "standalone", id), /cannot change the rubric/, "a standalone recording task is shared by every cohort");
  await assert.rejects(rubrics.setTaskRubric(amina as never, "task", id), /cannot change the rubric/);
  assert.equal((await rubrics.setTaskRubric(manager, "standalone", id)).templateId, id);
  await assert.rejects(rubrics.setTaskRubric(manager, "task", "missing-template"), /not available/);
  // A TASK-scoped or foreign row cannot be chosen through the library.
  table("rubricTemplate").push({ id: "scoped", scope: "TASK", taskId: "other-task", name: "Scoped", levels: [], archivedAt: null, createdByUserId: null });
  await assert.rejects(rubrics.setTaskRubric(manager, "task", "scoped"), /not available/);
  // The admin form's parser follows the same rule.
  assert.equal(await rubrics.parseTaskRubricChoice(""), null);
  assert.equal(await rubrics.parseTaskRubricChoice(id), id);
  await assert.rejects(rubrics.parseTaskRubricChoice("scoped"), /no longer available/);
});

test("the review screen scores against the task's rubric; a score from an old rubric is not shown as current", async () => {
  submission("s1", "amina");
  const { id } = await rubrics.saveRubric(teacher, null, { name: "Five step", levels: levels(5) });
  await review.scoreSubmission(teacher, "s1", 4);
  let loaded = (await review.loadSubmission(teacher, "s1"))!;
  assert.equal(loaded.score, 4);
  assert.equal(loaded.scoreRubricId, null, "scored on the built-in default");

  await rubrics.setTaskRubric(teacher, "task", id);
  await assert.doesNotReject(review.scoreSubmission(teacher, "s1", 5), "level 5 exists on the chosen rubric");
  // The fake ignores orderBy: put the newest score first, as `createdAt desc` does.
  table("rubricScore").reverse();
  loaded = (await review.loadSubmission(teacher, "s1"))!;
  assert.equal(loaded.score, 5);
  assert.equal(loaded.scoreRubricId, id);
  const roster = (await review.taskRoster(teacher, "task"))!;
  assert.equal(roster.entries[0].score, 5);

  // Switch back to the default: level 5 no longer exists and the old score does not count.
  await rubrics.setTaskRubric(teacher, "task", "built-in");
  await assert.rejects(review.scoreSubmission(teacher, "s1", 5), /rubric levels/);
  assert.equal((await review.taskRoster(teacher, "task"))!.entries[0].score, null);
  // The scale the score was given on is still known, for the student's view.
  assert.equal((await review.rubricById(id)).levels.length, 5);
  assert.equal((await review.rubricById(null)).levels.length, 4);
});

/* ---------- Part B: the marked copy ---------- */

async function pdfjs() {
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

async function textOf(bytes: Uint8Array) {
  const doc = await (await pdfjs()).getDocument({ data: bytes.slice(), disableFontFace: true, verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  return { pages, count: doc.numPages };
}

async function samplePdf(rotation = 0, crop?: [number, number, number, number]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  page.setRotation(degrees(rotation));
  if (crop) page.setCropBox(...crop);
  page.drawText("Worksheet", { x: 60, y: 700, size: 20, font: await doc.embedFont(StandardFonts.Helvetica) });
  return doc.save();
}

test("display frame matches the viewer (pdf.js) for every rotation, with an offset crop box", async () => {
  const lib = await pdfjs();
  for (const rotation of [0, 90, 180, 270]) {
    const bytes = await samplePdf(rotation, [40, 30, 500, 700]);
    const page = (await PDFDocument.load(bytes)).getPage(0);
    const frame = render.displayFrame(page);
    const viewport = (await (await lib.getDocument({ data: bytes.slice(), verbosity: 0 }).promise).getPage(1)).getViewport({ scale: 1 });
    assert.equal(Math.round(frame.width), Math.round(viewport.width), `width at ${rotation}°`);
    assert.equal(Math.round(frame.height), Math.round(viewport.height), `height at ${rotation}°`);
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [0.25, 0.7], [0.9, 0.1]]) {
      const user = frame.map(u * frame.width, v * frame.height);
      const [dx, dy] = viewport.convertToViewportPoint(user.x, user.y);
      assert.ok(Math.abs(dx - u * viewport.width) < 0.01 && Math.abs(dy - v * viewport.height) < 0.01, `(${u}, ${v}) at ${rotation}° -> (${dx}, ${dy})`);
    }
  }
});

test("drawable text keeps what the font has and degrades the rest", () => {
  const latin1 = (c: string) => c.charCodeAt(0) < 256;
  assert.equal(render.drawableText("Mā shāʾ Allāh!", latin1), "Ma sha' Allah!");
  assert.equal(render.drawableText("“Good” – well done", latin1), '"Good" - well done');
  assert.equal(render.drawableText("ما شاء الله", latin1).replace(/[? ]/g, ""), "");
});

test("render: marks flattened onto a copy, pages kept, a comments page appended, the input untouched", async () => {
  const source = await samplePdf();
  const before = Buffer.from(source).toString("base64");
  const out = await render.renderMarkedCopy({
    source: { kind: "pdf", bytes: source },
    annotations: [
      { page: 1, type: "pin", x: 0.5, y: 0.3, w: null, h: null, path: null, body: "Mā shāʾ Allāh, a careful answer.", color: "gold" },
      { page: 1, type: "highlight", x: 0.1, y: 0.4, w: 0.5, h: 0.05, path: null, body: null, color: "teal" },
      { page: 1, type: "pen", x: 0.2, y: 0.6, w: null, h: null, path: [[0.2, 0.6], [0.3, 0.62], [0.4, 0.6]], body: null, color: "rose" },
      { page: 9, type: "pin", x: 0.5, y: 0.5, w: null, h: null, path: null, body: "On a page that no longer exists", color: "teal" },
    ],
    summary: { task: "Map the boycott years", student: "Amina Yusuf", filename: "worksheet.pdf", rubric: "Got it (level 3 of 4, Built-in)", generatedAt: new Date("2026-12-03T12:00:00Z") },
    fonts: null,
  });
  assert.equal(Buffer.from(source).toString("base64"), before, "the source bytes are never modified");
  const { pages, count } = await textOf(out);
  assert.equal(count, 2);
  assert.match(pages[0], /Worksheet/);
  assert.match(pages[0], /\b1\b/, "the pin number is drawn on the page");
  assert.match(pages[1], /Marked copy/);
  assert.match(pages[1], /Amina Yusuf/);
  assert.match(pages[1], /Got it \(level 3 of 4/);
  assert.match(pages[1], /Ma sha[’'] Allah, a careful answer\./, "Helvetica fallback degrades accents instead of failing");
  assert.match(pages[1], /Page 9/);
});

test("render: an embedded Montserrat keeps transliteration accents", async () => {
  const { readFile } = await import("node:fs/promises");
  const fontDir = path.resolve(__dirname, "../public/fonts/montserrat");
  const out = await render.renderMarkedCopy({
    source: { kind: "pdf", bytes: await samplePdf() },
    annotations: [{ page: 1, type: "pin", x: 0.5, y: 0.3, w: null, h: null, path: null, body: "Mā shāʾ Allāh!", color: "gold" }],
    summary: { task: "Task", student: "Amina", filename: "w.pdf", rubric: null, generatedAt: new Date() },
    fonts: { regular: new Uint8Array(await readFile(path.join(fontDir, "montserrat-400.ttf"))), bold: new Uint8Array(await readFile(path.join(fontDir, "montserrat-600.ttf"))) },
  });
  const { pages } = await textOf(out);
  assert.match(pages[1].normalize("NFC"), /Mā shā. Allāh!/);
});

test("render: an image becomes a one-page PDF its own shape, EXIF orientation applied", async () => {
  // 200x100 stored, EXIF orientation 6 (shown rotated 90°): the viewer shows it 100 wide, 200 tall.
  const jpeg = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#ffffff" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const out = await render.renderMarkedCopy({
    source: { kind: "image", bytes: new Uint8Array(jpeg) },
    annotations: [{ page: 1, type: "highlight", x: 0.1, y: 0.1, w: 0.2, h: 0.2, path: null, body: null, color: "gold" }],
    summary: { task: "T", student: "S", filename: "photo.jpg", rubric: null, generatedAt: new Date() },
  });
  const doc = await PDFDocument.load(out);
  assert.equal(doc.getPageCount(), 2);
  const { width, height } = doc.getPage(0).getSize();
  assert.ok(Math.abs(width / height - 0.5) < 0.01, `portrait after EXIF rotation, got ${width}x${height}`);
});

test("render: unreadable or password-protected files give a clear refusal", async () => {
  const summary = { task: "T", student: "S", filename: "f", rubric: null, generatedAt: new Date() };
  await assert.rejects(render.renderMarkedCopy({ source: { kind: "pdf", bytes: new TextEncoder().encode("not a pdf") }, annotations: [], summary }), render.MarkedCopyError);
  await assert.rejects(render.renderMarkedCopy({ source: { kind: "image", bytes: new Uint8Array([1, 2, 3]) }, annotations: [], summary }), render.MarkedCopyError);
});

test("export access: only viewers of the submission; nothing is read from storage before the check", async () => {
  submission("s1", "amina");
  stored.set("uploads/s1.pdf", await samplePdf());
  for (const who of [null, bilal, other]) {
    const result = await marked.markedCopy(who as never, "s1-file");
    assert.deepEqual(result.ok ? "ok" : result.status, 404);
  }
  assert.deepEqual(reads, [], "no file read for a refused viewer");
  assert.equal((await marked.markedCopy(teacher, "../../etc")).ok, false);
  const ok = await marked.markedCopy(teacher, "s1-file");
  assert.ok(ok.ok);
  if (ok.ok) assert.equal(ok.filename, "worksheet (marked).pdf");
  assert.equal(stored.size, 1, "nothing new is stored");
});

test("export visibility: the student's copy has only released marks; the reviewer's has all", async () => {
  submission("s1", "amina");
  stored.set("uploads/s1.pdf", await samplePdf());
  await review.addAnnotation(teacher, "s1", { fileId: "s1-file", page: 1, type: "pin", x: 0.4, y: 0.4, body: "Not yet released note" });

  const staffCopy = await marked.markedCopy(teacher, "s1-file");
  assert.ok(staffCopy.ok);
  if (staffCopy.ok) assert.match((await textOf(staffCopy.bytes)).pages[1], /Not yet released note/);

  const early = await marked.markedCopy(amina, "s1-file");
  assert.ok(early.ok);
  if (early.ok) {
    const text = (await textOf(early.bytes)).pages[1];
    assert.doesNotMatch(text, /Not yet released note/);
    assert.match(text, /No pinned comments/);
  }

  await review.setReviewState(teacher, "s1", "complete");
  await review.releaseSubmissions(teacher, ["s1"]);
  const after = await marked.markedCopy(amina, "s1-file");
  assert.ok(after.ok);
  if (after.ok) assert.match((await textOf(after.bytes)).pages[1], /Not yet released note/);
});

test("export sources: Office files use their converted PDF; unsupported or oversized files are refused", async () => {
  submission("doc", "amina", {}, { storageKey: "uploads/doc.docx", filename: "essay.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", previewStatus: "READY", previewKey: "previews/doc.pdf" });
  stored.set("previews/doc.pdf", await samplePdf());
  const office = await marked.markedCopy(teacher, "doc-file");
  assert.ok(office.ok);
  assert.deepEqual(reads, ["previews/doc.pdf"], "the converted preview is read, never the .docx");

  submission("pending", "amina", {}, { storageKey: "uploads/p.docx", filename: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", previewStatus: "PENDING", previewKey: null });
  const pending = await marked.markedCopy(teacher, "pending-file");
  assert.equal(pending.ok ? 0 : pending.status, 422);

  submission("audio", "amina", {}, { storageKey: "uploads/a.webm", filename: "a.webm", contentType: "audio/webm" });
  assert.equal(((r) => (r.ok ? 0 : r.status))(await marked.markedCopy(teacher, "audio-file")), 422);

  submission("big", "amina", {}, { storageKey: "uploads/big.pdf", sizeBytes: marked.MARKED_COPY_MAX_BYTES + 1 });
  assert.equal(((r) => (r.ok ? 0 : r.status))(await marked.markedCopy(teacher, "big-file")), 413);
});
