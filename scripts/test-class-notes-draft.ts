/** Unsaved class notes and autosave (lib/notes/doc, draft, sync), over a
 * stand-in for localStorage and a small in-memory server with versions. */
import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";
import { cleanDoc, docFromText, isEmptyDoc, noteHash, noteText, searchKey, textDirection, timeLabel, type NoteDoc } from "../lib/notes/doc";
import { clearNoteDraft, noteDraftKey, noteDraftOnLoad, readNoteDraft, writeNoteDraft } from "../lib/notes/draft";
import { NoteSync, SAVE_AFTER_MS, SAVE_AT_LEAST_EVERY_MS, type NoteTransport, type SavedNote, type SaveResult } from "../lib/notes/sync";

const store = new Map<string, string>();
let blocked = false;
const guard = () => { if (blocked) throw new Error("SecurityError"); };
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => (guard(), store.get(k) ?? null),
    setItem: (k: string, v: string) => { guard(); store.set(k, v); },
    removeItem: (k: string) => { guard(); store.delete(k); },
  },
};
const key = noteDraftKey("amina", "s1");
const V1 = "2026-12-01T10:00:00.000Z", V2 = "2026-12-02T10:00:00.000Z";
const doc = docFromText;

/** The server's rule (saveNoteDoc): write only over the version named. */
class Server implements NoteTransport {
  note: SavedNote | null = null;
  saves = 0;
  /** What happens to the next saves: "ok" by default. */
  next: ("ok" | "offline" | "lost" | "too-long")[] = [];
  private clock = Date.parse(V2);
  write(text: string) { this.note = { doc: doc(text), updatedAt: new Date((this.clock += 1000)).toISOString() }; return this.note; }
  load = async () => this.note;
  save = async (input: { base: string; doc: NoteDoc }): Promise<SaveResult> => {
    const how = this.next.shift() ?? "ok";
    if (how === "offline") throw new TypeError("Failed to fetch");
    if (how === "too-long") return { kind: "failed", retry: false, message: "Too long." };
    if (this.note && this.note.updatedAt !== input.base) return { kind: "conflict", note: this.note };
    this.saves += 1;
    this.note = isEmptyDoc(input.doc) ? null : { doc: input.doc, updatedAt: new Date((this.clock += 1000)).toISOString() };
    if (how === "lost") throw new TypeError("Failed to fetch");
    return { kind: "saved", updatedAt: this.note?.updatedAt ?? null };
  };
  get text() { return this.note && noteText(this.note.doc); }
}
const pass = async (ms: number) => { mock.timers.tick(ms); for (let i = 0; i < 20; i++) await Promise.resolve(); };
const seen = (s: NoteSync) => noteText(s.getState().doc);
beforeEach(() => { store.clear(); blocked = false; mock.timers.reset(); mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse(V2) }); });

test("only the editor's own nodes, marks and attributes survive; nothing can carry HTML or a link", () => {
  const dirty = {
    type: "doc",
    content: [
      { type: "paragraph", attrs: { onclick: "x", style: "position:fixed" }, content: [{ type: "text", text: "<img src=x onerror=alert(1)>\u0000", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }, { type: "bold", attrs: { class: "x" } }] }] },
      { type: "image", attrs: { src: "https://evil.example/x.png" } },
      { type: "iframe", content: [{ type: "paragraph", content: [{ type: "text", text: "kept text" }] }] },
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "H" }] },
      { type: "taskList", content: [{ type: "taskItem", attrs: { checked: "yes" }, content: [] }] },
      { type: "paragraph", content: [{ type: "timestamp", attrs: { seconds: "12.9", x: 1 } }, { type: "timestamp", attrs: { seconds: -4 } }, { type: "timestamp", attrs: { seconds: "javascript:1" } }] },
      null, 7,
    ],
  };
  assert.deepEqual(cleanDoc(dirty).content, [
    { type: "paragraph", content: [{ type: "text", text: "<img src=x onerror=alert(1)>", marks: [{ type: "bold" }] }] },
    { type: "paragraph", content: [{ type: "text", text: "kept text" }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "H" }] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] }] },
    { type: "paragraph", content: [{ type: "timestamp", attrs: { seconds: 12 } }] },
  ]);
  for (const bad of [null, "x", 5, [], { content: "x" }]) assert.deepEqual(cleanDoc(bad), { type: "doc", content: [{ type: "paragraph" }] });
  let deep: object = { type: "text", text: "deep" };
  for (let i = 0; i < 5000; i++) deep = { type: "blockquote", content: [deep] };
  assert.doesNotThrow(() => cleanDoc({ content: [deep] }));
});

test("plain text, direction, times and search", () => {
  const old = "First\n\n• old bullet\nبنو ہاشم";
  assert.equal(noteText(docFromText(old)), old, "an older note reads exactly as it was typed");
  assert.equal(noteHash(doc("a")), noteHash(JSON.parse('{"content":[{"content":[{"text":"a","type":"text"}],"type":"paragraph"}],"type":"doc"}')), "key order (MySQL JSON) does not matter");
  assert.deepEqual([textDirection("1. بنو ہاشم Makkah"), textDirection("The قرآن"), textDirection("12:30")], ["rtl", "ltr", null]);
  assert.deepEqual([timeLabel(5), timeLabel(754), timeLabel(3725)], ["0:05", "12:34", "1:02:05"]);
  const has = (text: string, q: string) => searchKey(text).includes(searchKey(q));
  assert.ok(has("إِنَّ مَعَ الْعُسْرِ يُسْرًا", "ان مع العسر يسرا"), "without vowel marks");
  assert.ok(has("ہجرت کی کتاب", "هجرت كي كتاب"), "typed on an Arabic keyboard");
  assert.ok(has("Banū Hāshim and the Kaʿbah", "banu hashim") && has("the Kaʿbah", "kabah"));
  assert.equal(isEmptyDoc(cleanDoc({ content: [{ type: "bulletList", content: [{ type: "listItem", content: [] }] }] })), true);
});

test("drafts are kept per student and per class; one from before formatting still opens", () => {
  writeNoteDraft(key, { doc: doc("Hijrah"), base: "", sent: [] });
  assert.equal(noteText(readNoteDraft(key)!.doc), "Hijrah");
  assert.equal(readNoteDraft(noteDraftKey("bilal", "s1")), null);
  store.set(key, JSON.stringify({ body: "Old\ndraft", base: V1 }));
  assert.equal(noteText(readNoteDraft(key)!.doc), "Old\ndraft");
  for (const bad of ["{", "null", "7", '{"body":1,"base":""}', '{"doc":{},"base":3}']) { store.set(key, bad); assert.equal(readNoteDraft(key), null, bad); }
  blocked = true;
  assert.equal(readNoteDraft(key), null);
  assert.equal(writeNoteDraft(key, { doc: doc("x"), base: "", sent: [] }), null);
  assert.doesNotThrow(() => clearNoteDraft(key));
  blocked = false;
  const mine = writeNoteDraft(key, { doc: doc("mine"), base: "", sent: [] });
  store.set(key, "written by another tab");
  clearNoteDraft(key, mine);
  assert.equal(store.get(key), "written by another tab");
});

test("on load: restore over the version it was started from, ask when the note is newer", () => {
  const note = { doc: doc("Saved"), updatedAt: V1 };
  const draft = (text: string, base: string, sent: string[] = []) => ({ doc: doc(text), base, sent });
  assert.equal(noteDraftOnLoad(null, note), "none");
  assert.equal(noteDraftOnLoad(draft("Typed", ""), null), "restore");
  assert.equal(noteDraftOnLoad(draft("", ""), null), "none");
  assert.equal(noteDraftOnLoad(draft("Saved and more", V1), note), "restore");
  assert.equal(noteDraftOnLoad(draft("Saved", ""), note), "none");
  assert.equal(noteDraftOnLoad(draft("Typed", ""), note), "choose");
  assert.equal(noteDraftOnLoad(draft("Saved and more", "", [noteHash(note.doc)]), note), "restore", "the newer note is this draft's own save, whose reply was lost");
});

test("autosave: soon after a pause, and at least every few seconds while typing", async () => {
  const server = new Server();
  const sync = new NoteSync(key, server, null);
  sync.start();
  assert.equal(sync.getState().status, "idle");
  sync.change(doc("One"));
  assert.equal(sync.getState().status, "saving");
  assert.equal(noteText(readNoteDraft(key)!.doc), "One", "on the device at once");
  await pass(SAVE_AFTER_MS);
  assert.deepEqual([server.text, sync.getState().status, readNoteDraft(key)], ["One", "saved", null]);
  let typed = 0;
  for (; server.saves < 2 && typed < 100; typed++) { sync.change(doc(`One ${typed}`)); await pass(500); }
  assert.ok(typed * 500 <= SAVE_AT_LEAST_EVERY_MS + 500, `saved after ${typed * 500} ms of non-stop typing`);
  assert.equal(await sync.flush(), true);
  assert.equal(server.text, `One ${typed - 1}`);
  const { saves } = server;
  sync.change(sync.getState().doc);
  await pass(20_000);
  assert.equal(server.saves, saves, "nothing changed, nothing sent");
});

test("offline: kept on the device, retried, and saved when the connection is back", async () => {
  const server = new Server();
  server.next = ["offline", "offline"];
  const sync = new NoteSync(key, server, null);
  sync.change(doc("Offline"));
  await pass(SAVE_AFTER_MS);
  assert.deepEqual([sync.getState().status, sync.getState().kept, server.text], ["unsaved", true, null]);
  sync.change(doc("Offline, still typing"));
  assert.equal(sync.getState().status, "unsaved", "does not claim to be saving");
  assert.equal(await sync.flush(), false);
  sync.retry();
  await pass(0);
  assert.deepEqual([server.text, sync.getState().status, readNoteDraft(key)], ["Offline, still typing", "saved", null]);
  blocked = true;
  server.next = ["offline"];
  sync.change(doc("No storage"));
  await pass(SAVE_AFTER_MS);
  assert.equal(sync.getState().kept, false, "says so when even the device cannot keep it");
});

test("a reload mid-typing picks the draft up and saves it", async () => {
  const server = new Server();
  server.write("Saved");
  const page = new NoteSync(key, server, server.note);
  page.change(doc("Saved, then typed"));
  page.stop();
  const again = new NoteSync(key, server, server.note);
  again.start();
  assert.equal(seen(again), "Saved, then typed");
  await pass(0);
  assert.equal(server.text, "Saved, then typed");
});

test("a save whose reply was lost is our own, not a conflict: same page and after a reload", async () => {
  const server = new Server();
  server.next = ["lost"];
  const sync = new NoteSync(key, server, null);
  sync.change(doc("A"));
  await pass(SAVE_AFTER_MS);
  assert.equal(sync.getState().status, "unsaved");
  sync.change(doc("A b"));
  sync.retry();
  await pass(0);
  assert.deepEqual([server.text, sync.getState().conflict], ["A b", null]);
  server.next = ["lost"];
  sync.change(doc("A b c"));
  await pass(SAVE_AFTER_MS);
  sync.change(doc("A b c d"));
  sync.stop();
  const again = new NoteSync(key, server, server.note);
  again.start();
  await pass(0);
  assert.deepEqual([server.text, again.getState().conflict], ["A b c d", null]);
});

test("a newer note from another device is never overwritten; the student chooses", async () => {
  for (const [choice, expected] of [["mine", "Phone"], ["theirs", "Laptop"], ["both", "Laptop\n\nPhone"]] as const) {
    store.clear();
    const server = new Server();
    server.write("Start");
    const phone = new NoteSync(key, server, server.note);
    server.write("Laptop");
    phone.change(doc("Phone"));
    await pass(SAVE_AFTER_MS);
    assert.equal(server.text, "Laptop");
    assert.equal(noteText(phone.getState().conflict!.doc), "Laptop");
    assert.equal(await phone.flush(), false);
    await pass(60_000);
    assert.equal(server.text, "Laptop", "still waiting for the choice");
    assert.equal(noteText(readNoteDraft(key)!.doc), "Phone", "and still on the device");
    phone.resolve(choice);
    await pass(0);
    assert.equal(server.text, expected);
    assert.equal(seen(phone), expected);
    assert.deepEqual([phone.getState().status, phone.getState().conflict, readNoteDraft(key)], ["saved", null, null]);
  }
});

test("an old draft against a newer note asks on load; opening fetches a newer note", async () => {
  const server = new Server();
  const old = { ...server.write("Old") };
  store.set(key, JSON.stringify({ body: "Draft", base: V1 }));
  const sync = new NoteSync(key, server, server.note);
  sync.start();
  await pass(60_000);
  assert.ok(sync.getState().conflict);
  assert.equal(server.text, "Old");
  store.clear();
  const stale = new NoteSync(key, server, old);
  server.write("Newer");
  await stale.refresh();
  assert.equal(seen(stale), "Newer");
  assert.equal(stale.getState().revision, 1, "the editor is told to show it");
});

test("text the server will not take is kept, not sent over and over", async () => {
  const server = new Server();
  server.next = ["too-long", "too-long", "too-long"];
  const sync = new NoteSync(key, server, null);
  sync.change(doc("Long"));
  await pass(SAVE_AFTER_MS);
  assert.deepEqual([sync.getState().status, sync.getState().message], ["unsaved", "Too long."]);
  await pass(120_000);
  assert.equal(server.next.length, 2);
  assert.equal(await sync.flush(), false);
  server.next = [];
  sync.change(doc("Short"));
  await pass(SAVE_AFTER_MS);
  assert.deepEqual([server.text, sync.getState().message], ["Short", null]);
});

test("clearing everything removes the note, and writing again starts a new one", async () => {
  const server = new Server();
  server.write("Something");
  const sync = new NoteSync(key, server, server.note);
  sync.change(doc(""));
  await pass(SAVE_AFTER_MS);
  assert.deepEqual([server.note, sync.getState().status], [null, "idle"]);
  sync.change(doc("Again"));
  await pass(SAVE_AFTER_MS);
  assert.equal(server.text, "Again");
});
