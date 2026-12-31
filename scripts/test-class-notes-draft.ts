/** Unsaved class notes kept on the device (lib/notes/draft), over a stand-in
 * for localStorage, and the save wrapper that must never lose the text. */
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { clearNoteDraft, NOTE_DRAFT_NOT_KEPT, NOTE_FILES_AGAIN, NOTE_SAVE_FAILED, noteDraftKey, noteDraftOnLoad, readNoteDraft, saveKeepingDraft, writeNoteDraft } from "../lib/notes/draft";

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
type State = { error?: string; savedAt?: string };
const form = (body: string, base = "", extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ body, base, typed: "1", ...extra })) f.set(k, v);
  return f;
};
beforeEach(() => { store.clear(); blocked = false; });

test("drafts are kept per student and per class; bad or blocked storage is no draft", () => {
  writeNoteDraft(key, { body: "Hijrah", base: "" });
  assert.deepEqual(readNoteDraft(key), { body: "Hijrah", base: "" });
  assert.equal(readNoteDraft(noteDraftKey("bilal", "s1")), null);
  assert.equal(readNoteDraft(noteDraftKey("amina", "s2")), null);
  for (const bad of ["{", "null", "7", '{"body":1,"base":""}']) { store.set(key, bad); assert.equal(readNoteDraft(key), null, bad); }
  blocked = true;
  assert.equal(readNoteDraft(key), null);
  assert.equal(writeNoteDraft(key, { body: "x", base: "" }), false);
  assert.doesNotThrow(() => clearNoteDraft(key));
});

test("on load: restore over the version it was started from, ask when the note is newer", () => {
  const note = { body: "Saved", updatedAt: V1 };
  assert.equal(noteDraftOnLoad(null, note), "none");
  assert.equal(noteDraftOnLoad({ body: "Typed", base: "" }, null), "restore");
  assert.equal(noteDraftOnLoad({ body: "Saved and more", base: V1 }, note), "restore");
  assert.equal(noteDraftOnLoad({ body: "", base: V1 }, note), "restore", "clearing the text is an edit too");
  assert.equal(noteDraftOnLoad({ body: "Typed", base: V1 }, { body: "Newer", updatedAt: V2 }), "choose");
  assert.equal(noteDraftOnLoad({ body: "Typed", base: "" }, note), "choose", "first saved on another device");
  assert.equal(noteDraftOnLoad({ body: " Saved\r\n", base: "" }, note), "none", "saved, but the reply was lost");
});

test("the draft is cleared only by a confirmed save", async () => {
  writeNoteDraft(key, { body: "Typed", base: V1 });
  const refused = await saveKeepingDraft<State>(key, async () => ({ error: "Please sign in again." }), {}, form("Typed", V1));
  assert.equal(refused.error, "Please sign in again.");
  assert.deepEqual(readNoteDraft(key), { body: "Typed", base: V1 });
  const saved = await saveKeepingDraft<State>(key, async () => ({ savedAt: V2 }), refused, form("Typed", V1));
  assert.deepEqual(saved, { savedAt: V2 });
  assert.equal(readNoteDraft(key), null);
});

test("a rejected call (offline, or an action replaced by a deploy) keeps the text and says to reload", async () => {
  const stale = async (): Promise<State> => { throw new Error('Server Action "abc" was not found on the server.'); };
  const result = await saveKeepingDraft<State>(key, stale, { savedAt: V1 }, form("Typed"));
  assert.deepEqual(result, { error: NOTE_SAVE_FAILED }, "the earlier save is not reported again");
  assert.equal(readNoteDraft(key)?.body, "Typed");
  const files = await saveKeepingDraft<State>(key, stale, {}, form("Typed", "", { noteFileToken: "t" }));
  assert.ok(files.error?.includes(NOTE_FILES_AGAIN));
  blocked = true;
  assert.ok((await saveKeepingDraft<State>(key, stale, {}, form("Typed"))).error?.includes(NOTE_DRAFT_NOT_KEPT));
});
