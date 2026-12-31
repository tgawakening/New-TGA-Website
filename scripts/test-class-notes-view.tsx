/** How notes are shown: read-only content, My notes, and the class page's
 * default view, rendered to HTML. */
import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import { cleanDoc, docFromText } from "../lib/notes/doc";
import { sessionFixture } from "../lib/classwork/fixtures";
import { notesTask } from "../lib/classwork/status";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }, filename: string) => void> };
Module._extensions[".css"] = (m, filename) => {
  m.exports = filename.endsWith(".module.css") ? new Proxy({}, { get: (_, key) => (key === "__esModule" ? false : String(key)) }) : {};
};
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
mock.module("next/navigation", { namedExports: { useRouter: () => router, usePathname: () => "/classes/s7", useSearchParams: () => new URLSearchParams() } });

let React: typeof import("react");
let html: (element: React.ReactElement) => string;
let content: typeof import("../components/notes/note-content");
let mine: typeof import("../components/notes/my-notes");
let view: typeof import("../components/classwork/session-view");
before(async () => {
  React = await import("react");
  html = (await import("react-dom/server")).renderToStaticMarkup;
  content = await import("../components/notes/note-content");
  mine = await import("../components/notes/my-notes");
  view = await import("../components/classwork/session-view");
});

test("content is escaped text in known elements, with times and direction", () => {
  const out = html(
    React.createElement(content.NoteContent, {
      doc: cleanDoc({
        content: [
          { type: "paragraph", content: [{ type: "text", text: "<script>alert(1)</script>", marks: [{ type: "bold" }, { type: "highlight" }] }] },
          { type: "paragraph", content: [{ type: "text", text: "بنو ہاشم" }, { type: "timestamp", attrs: { seconds: 754 } }] },
          { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "صبر" }] }] }] },
        ],
      }),
    }),
  );
  assert.ok(!out.includes("<script"), out);
  assert.match(out, /<mark><strong>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/strong><\/mark>/);
  assert.match(out, /<p dir="rtl">بنو ہاشم<span class="note-time"[^>]*>12:34<\/span><\/p>/);
  assert.match(out, /<li dir="rtl" data-checked="true">/);
});

test("class page: no notes box, one clear button; the notes task is listed with Start", () => {
  const data = sessionFixture(new Date("2026-12-31T12:00:00Z"), "past");
  const page = (note: { id: string; doc: ReturnType<typeof docFromText>; updatedAt: string; files: [] } | null) =>
    html(React.createElement(view.SessionView, { data, tab: "overview", taskPanel: null, basePath: "/classes/s7", notes: { userId: "u", scopeId: "s7", note, task: notesTask(data.summary.tasks) } }));
  const empty = page(null);
  assert.match(empty, /Take notes while watching/);
  assert.ok(!/<textarea|contenteditable|role="toolbar"/.test(empty));
  assert.match(empty, /Notes: the boycott years/);
  assert.match(empty, />Start</);
  const saved = page({ id: "n", doc: docFromText("Written"), updatedAt: "2026-12-30T10:00:00.000Z", files: [] });
  assert.match(saved, /Open my notes/);
  assert.ok(!saved.includes("Take notes while watching"));
});

test("the notes task: one still open to hand in comes first; other types never", () => {
  const task = (id: string, type: "notes" | "drawing", maySubmit: boolean) => ({ id, type, maySubmit });
  assert.equal(notesTask([task("d", "drawing", true)]), null);
  assert.equal(notesTask([task("d", "drawing", true), task("a", "notes", false), task("b", "notes", true)])?.id, "b");
  assert.equal(notesTask([task("a", "notes", false)])?.id, "a");
});

test("My notes links every note to its own class", () => {
  const out = html(React.createElement(mine.MyNotes, { notes: [{ id: "1", title: "Makkah", href: "/classes/s1?notes=open", date: "2026-12-01T10:00:00.000Z", text: "بنو ہاشم", files: 1, updatedAt: "2026-12-01T10:00:00.000Z" }] }));
  assert.match(out, /href="\/classes\/s1\?notes=open"/);
  assert.match(out, /dir="rtl"[^>]*>بنو ہاشم/);
  assert.match(html(React.createElement(mine.MyNotes, { notes: [] })), /No notes yet/);
});
