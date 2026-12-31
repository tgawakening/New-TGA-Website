/** Class notes as a PDF (Arabic and Urdu included) and handing them in: the
 * real lib/notes/pdf and hand-in modules, with the class, the note, storage and
 * submitTask replaced. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { cleanDoc, docFromText, type NoteDoc } from "../lib/notes/doc";

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
class NotesError extends Error {}
class NoteConflictError extends Error {}
type Task = { id: string; title: string; type: string | null; maySubmit: boolean };
let note: { doc: NoteDoc; updatedAt: string } | null | undefined;
let tasks: Task[] = [];
let stored: { key: string; bytes: Uint8Array; filename: string }[] = [];
let deleted: string[] = [];
let submitted: unknown[][] = [];
let queued: string[] = [];
let refuse: string | null = null;

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/notes/notes.ts"), { namedExports: { NotesError, NoteConflictError, studentNote: async (userId: string) => (userId === "amina" ? note : undefined) } });
mock.module(file("../lib/classwork/live-classes.ts"), {
  namedExports: { sessionPage: async (_u: string, id: string) => (id === "s1" ? { summary: { title: "The boycott / Banū Hāshim", tasks } } : null), recordingPage: async (_u: string, id: string) => (id === "r1" ? { title: "Welcome", tasks } : null) },
});
mock.module(file("../lib/files/preview-pipeline.ts"), { namedExports: { enqueueTargetPreview: async (_t: string, id: string) => void queued.push(id) } });
mock.module(file("../lib/lms/tasks.ts"), { namedExports: { submitTask: async (...args: unknown[]) => { if (refuse) throw new Error(refuse); submitted.push(args); return { attachmentIds: ["att1"] }; } } });
mock.module(file("../lib/sirah/direct-upload.ts"), {
  namedExports: { storePrivateFile: async (bytes: Uint8Array, filename: string, type: string) => { stored.push({ key: "uploads/k", bytes, filename }); return { key: "uploads/k", filename, type, size: bytes.length }; }, deletePrivateAttachment: async (key: string) => void deleted.push(key) },
});

let handIn: typeof import("../lib/notes/hand-in");
let pdf: typeof import("../lib/notes/pdf");
before(async () => {
  handIn = await import("../lib/notes/hand-in");
  pdf = await import("../lib/notes/pdf");
});
const amina = { id: "amina", fullName: "Amina" };
const V = "2026-12-31T10:00:00.000Z";
beforeEach(() => {
  note = { doc: docFromText("My notes"), updatedAt: V };
  tasks = [{ id: "essay", title: "Essay", type: "reflection", maySubmit: true }, { id: "notes", title: "Notes", type: "notes", maySubmit: true }];
  stored = []; deleted = []; submitted = []; queued = []; refuse = null;
});

const make = (doc: NoteDoc) => pdf.notePdf({ title: "سیرت: The boycott", student: "Amina", when: "Saved today", doc });
async function open(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, verbosity: 0 }).promise;
}
/** Page 1 as pixels: where the ink is, as fractions of the page's width. */
async function ink(bytes: Uint8Array, fromY: number, toY: number) {
  const page = await (await open(bytes)).getPage(1);
  const viewport = page.getViewport({ scale: 1 });
  const { createCanvas } = await import("@napi-rs/canvas");
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: context as unknown as CanvasRenderingContext2D, viewport }).promise;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let left = canvas.width, right = 0;
  for (let y = fromY; y < toY; y++) for (let x = 0; x < canvas.width; x++) if (data[(y * canvas.width + x) * 4] < 140) { left = Math.min(left, x); right = Math.max(right, x); }
  return { left: left / canvas.width, right: right / canvas.width };
}

test("PDF: Arabic and Urdu read from the right, English from the left", async () => {
  const urdu = await ink(make(docFromText("بنو ہاشم کو تین سال تک محصور رکھا گیا")), 170, 240);
  assert.ok(urdu.right > 0.88 && urdu.left > 0.4, `Urdu starts at the right margin: ${JSON.stringify(urdu)}`);
  const arabic = await ink(make(docFromText("إِنَّ مَعَ الْعُسْرِ يُسْرًا")), 170, 240);
  assert.ok(arabic.right > 0.88 && arabic.left > 0.6, JSON.stringify(arabic));
  const english = await ink(make(docFromText("Banū Hāshim were confined")), 170, 240);
  assert.ok(english.left < 0.11 && english.right < 0.5, JSON.stringify(english));
  assert.deepEqual([pdf.noteTextDirection("یہ Makkah ہے"), pdf.noteTextDirection("Makkah مکہ"), pdf.noteTextDirection("12:30")], ["rtl", "ltr", "ltr"]);
});

test("PDF: letters are joined, not drawn one by one", async () => {
  // Joined, a word is far narrower than its letters kept apart (zero-width non-joiners).
  const word = "محبت پیغمبر سبحان";
  const joined = await ink(make(docFromText(word)), 170, 240);
  const apart = await ink(make(docFromText(word.replace(/(\S)(?=\S)/g, "$1\u200c"))), 170, 240);
  assert.ok(joined.right - joined.left < (apart.right - apart.left) * 0.8, `${JSON.stringify(joined)} against ${JSON.stringify(apart)}`);
});

test("PDF: the fonts hold every Urdu and Arabic letter, the marks and the transliteration", async () => {
  const fontkit = (await import("@pdf-lib/fontkit")).default as unknown as { create(b: Uint8Array): { hasGlyphForCodePoint(c: number): boolean } };
  const font = (name: string) => fontkit.create(readFileSync(path.resolve(__dirname, "../public/fonts", name)));
  const missing = (name: string, text: string) => { const f = font(name); return [...text].filter((c) => c.trim() && !f.hasGlyphForCodePoint(c.codePointAt(0)!)); };
  const script = "ابپتٹثجچحخدڈذرڑزژسشصضطظعغفقکگلمنںوہھءیےئؤأإآةىكيه ًٌٍَُِّْٰ ۔،؟؛ﷺ ʾʿ ۰۱۲۳۴۵۶۷۸۹ ٠١٢٣٤٥٦٧٨٩";
  for (const name of ["amiri/Amiri-Regular.ttf", "amiri/Amiri-Bold.ttf"]) assert.deepEqual(missing(name, script), [], name);
  for (const name of ["montserrat/montserrat-400.ttf", "montserrat/montserrat-700.ttf"]) assert.deepEqual(missing(name, "ĀāĪīŪūḤḥṢṣḌḍṬṭẒẓ–—“”"), [], name);
});

test("PDF: every kind of block, mixed directions and long notes run over pages", async () => {
  const t = (text: string, ...marks: string[]) => ({ type: "text", text, marks: marks.map((type) => ({ type })) });
  const line = (i: number) => ({ type: "paragraph", content: [t(`Line ${i} `), t("bold", "bold", "italic", "underline", "highlight"), t(" اردو متن کے ساتھ (Makkah 622) "), { type: "timestamp", attrs: { seconds: i * 61 } }] });
  const list = (type: string, item: string) => ({ type, content: [{ type: item, attrs: { checked: true }, content: [line(1), { type: "bulletList", content: [{ type: "listItem", content: [line(2)] }] }] }] });
  const doc = cleanDoc({ content: [{ type: "heading", attrs: { level: 2 }, content: [t("Heading")] }, list("bulletList", "listItem"), list("orderedList", "listItem"), list("taskList", "taskItem"), { type: "blockquote", content: [line(3)] }, ...Array.from({ length: 120 }, (_, i) => line(i)), { type: "paragraph", content: [t("x".repeat(900))] }, { type: "paragraph" }] });
  const opened = await open(make(doc));
  assert.ok(opened.numPages >= 4, `${opened.numPages} pages`);
  const last = (await (await opened.getPage(opened.numPages)).getTextContent()).items.map((i) => ("str" in i ? i.str : "")).join(" ");
  assert.match(last, new RegExp(`Page ${opened.numPages}`));
});

test("handing in sends the note as a PDF to the class's notes task, keeping any earlier link", async () => {
  await handIn.handInNote(amina, "s1", { taskId: "notes", base: V }, null);
  assert.deepEqual(submitted, [["amina", "notes", null, null, [{ key: "uploads/k", filename: "Class notes - The boycott Banū Hāshim.pdf", type: "application/pdf", size: stored[0].bytes.length }]]]);
  assert.equal(Buffer.from(stored[0].bytes.slice(0, 5)).toString(), "%PDF-");
  assert.deepEqual([queued, deleted], [["att1"], []]);
  await handIn.handInNote(amina, "r1", { taskId: "notes", base: V }, null);
  assert.equal(submitted.length, 2, "a standalone recording's task too");
});

test("handing in is refused for another version, another task, a locked one, or nothing written", async () => {
  const go = (input: Partial<{ taskId: string; base: string }> = {}, scope = "s1", who = amina) => handIn.handInNote(who, scope, { taskId: "notes", base: V, ...input }, null);
  await assert.rejects(go({ base: "2026-01-01T00:00:00.000Z" }), NoteConflictError);
  await assert.rejects(go({ taskId: "essay" }), /no notes task/);
  await assert.rejects(go({ taskId: "someone-elses" }), /no notes task/);
  await assert.rejects(go({}, "s2"), /not available/);
  await assert.rejects(go({}, "s1", { id: "bilal", fullName: "Bilal" }), /not available/);
  tasks[1].maySubmit = false;
  await assert.rejects(go(), /looking at this work now/);
  tasks[1].maySubmit = true;
  note = { doc: docFromText("  "), updatedAt: V };
  await assert.rejects(go(), /nothing in these notes/);
  assert.deepEqual([stored, submitted], [[], []], "nothing was stored or handed in");
  note = { doc: docFromText("Text"), updatedAt: V };
  refuse = "A submission can have up to 5 files.";
  await assert.rejects(go(), (error: Error) => error instanceof NotesError && /up to 5 files/.test(error.message));
  assert.deepEqual(deleted, ["uploads/k"], "the unused PDF is removed");
});

test("the download has a readable name", async () => {
  const { filename, bytes } = await handIn.downloadNote(amina, "s1", null);
  assert.equal(filename, "Class notes - The boycott Banū Hāshim.pdf");
  assert.ok(bytes.length > 1000);
});
