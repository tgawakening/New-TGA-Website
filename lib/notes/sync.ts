import { cleanDoc, isEmptyDoc, noteHash, type NoteDoc } from "./doc";
import { clearNoteDraft, noteDraftOnLoad, readNoteDraft, writeNoteDraft } from "./draft";

/* Keeps one class note saved: every change goes to the device at once and to
 * the server a moment later. Client-safe, no React: components/notes read it
 * through subscribe/getState.
 *
 * Each save names the version it was started from (`base`). The server refuses
 * it if the note has changed since; then either the change was our own (a reply
 * that got lost) and saving goes on, or the student is asked which to keep. */

export type SavedNote = { doc: NoteDoc; updatedAt: string };
export type SaveResult =
  | { kind: "saved"; updatedAt: string | null }
  | { kind: "conflict"; note: SavedNote }
  /** `retry` false: sending the same again cannot help (e.g. too long). */
  | { kind: "failed"; message?: string; retry: boolean };
export type NoteTransport = {
  load(): Promise<SavedNote | null | undefined>;
  save(input: { base: string; doc: NoteDoc }, options: { leaving: boolean }): Promise<SaveResult>;
};

export type SyncStatus = "idle" | "saving" | "saved" | "unsaved";
export type SyncState = {
  doc: NoteDoc;
  /** Changes when `doc` was replaced from outside the editor, which must then reload it. */
  revision: number;
  status: SyncStatus;
  message: string | null;
  /** False when even this device could not keep the unsaved text. */
  kept: boolean;
  /** The newer saved note that the text here would have replaced. */
  conflict: SavedNote | null;
};

export const SAVE_AFTER_MS = 1500;
export const SAVE_AT_LEAST_EVERY_MS = 5000;
const RETRY_MS = [4000, 10_000, 30_000];

export class NoteSync {
  private state: SyncState;
  private listeners = new Set<() => void>();
  private base: string;
  private baseHash: string;
  private sent: string[] = [];
  private written: string | null = null;
  private dirty = false;
  private dirtySince = 0;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  /** The server will not take this text as it is: wait for the next change. */
  private refused = false;

  constructor(
    private key: string,
    private transport: NoteTransport,
    note: SavedNote | null,
  ) {
    const doc = cleanDoc(note?.doc);
    this.base = note?.updatedAt ?? "";
    this.baseHash = noteHash(doc);
    this.state = { doc, revision: 0, status: note ? "saved" : "idle", message: null, kept: true, conflict: null };
  }

  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  get version() {
    return this.base;
  }

  /** On page load: pick up a draft this device kept, and get it saved. */
  start() {
    const draft = readNoteDraft(this.key);
    const saved = this.base ? { doc: this.state.doc, updatedAt: this.base } : null;
    const next = noteDraftOnLoad(draft, saved);
    if (!draft) return;
    if (next === "none") return clearNoteDraft(this.key);
    this.dirty = true;
    this.sent = draft.sent;
    this.set({ doc: draft.doc, revision: this.state.revision + 1 });
    if (next === "choose") return this.set({ conflict: saved, status: "unsaved" });
    this.base = saved?.updatedAt ?? "";
    this.keep();
    this.schedule(0);
  }

  /** Fetch the saved note: the page may be old, or another device ahead. */
  async refresh() {
    if (this.running || this.dirty || this.state.conflict) return;
    const before = this.base;
    const note = await this.transport.load().catch(() => undefined);
    if (note === undefined || this.dirty || this.running || this.base !== before || (note?.updatedAt ?? "") === before) return;
    this.adopt(note);
    this.set({ doc: cleanDoc(note?.doc), revision: this.state.revision + 1, status: note ? "saved" : "idle" });
  }

  change(value: unknown) {
    const doc = cleanDoc(value);
    if (noteHash(doc) === noteHash(this.state.doc)) return;
    this.state = { ...this.state, doc };
    if (!this.running && !this.state.conflict && !this.sent.length && noteHash(doc) === this.baseHash) return this.settle();
    if (!this.dirty) this.dirtySince = Date.now();
    this.dirty = true;
    this.refused = false;
    this.keep();
    if (this.state.conflict) return this.set({});
    // While saving is failing, keep saying so until a save gets through.
    this.set({ status: this.failures ? "unsaved" : "saving" });
    if (!this.failures) this.schedule(Math.max(0, Math.min(SAVE_AFTER_MS, this.dirtySince + SAVE_AT_LEAST_EVERY_MS - Date.now())));
  }

  /** Save now. True once everything written is on the server. */
  async flush(options = { leaving: false }): Promise<boolean> {
    this.stopTimer();
    for (let i = 0; i < 4 && (this.dirty || this.running); i++) {
      if (this.state.conflict) return false;
      const failed = this.failures;
      await (this.running ?? this.run(options.leaving));
      if (this.refused || this.failures > failed) return false;
    }
    this.stopTimer();
    if (this.dirty) this.schedule(SAVE_AFTER_MS);
    return !this.dirty && !this.state.conflict;
  }

  /** The connection is back. */
  retry() {
    if (this.dirty && !this.state.conflict) this.schedule(0);
  }

  resolve(choice: "mine" | "theirs" | "both") {
    const theirs = this.state.conflict;
    if (!theirs) return;
    this.adopt(theirs);
    const mine = this.state.doc;
    if (choice === "theirs") {
      this.set({ doc: cleanDoc(theirs.doc), revision: this.state.revision + 1, conflict: null });
      return this.settle();
    }
    const doc = choice === "mine" ? mine : cleanDoc({ content: [...theirs.doc.content, { type: "paragraph" }, ...mine.content] });
    this.dirty = true;
    this.set({ doc, revision: this.state.revision + (choice === "both" ? 1 : 0), conflict: null, status: "saving", message: null });
    this.keep();
    this.schedule(0);
  }

  /** A file was added to a class with no note yet, which made one. */
  noteCreated(updatedAt: string) {
    if (!this.base) this.base = updatedAt;
  }

  stop() {
    this.stopTimer();
  }

  private adopt(note: SavedNote | null) {
    this.base = note?.updatedAt ?? "";
    this.baseHash = noteHash(cleanDoc(note?.doc));
    this.sent = [];
  }
  private keep() {
    this.written = writeNoteDraft(this.key, { doc: this.state.doc, base: this.base, sent: this.sent });
    if (this.state.kept !== Boolean(this.written)) this.state = { ...this.state, kept: Boolean(this.written) };
  }
  private settle() {
    this.stopTimer();
    this.dirty = false;
    this.failures = 0;
    if (this.written) clearNoteDraft(this.key, this.written);
    else clearNoteDraft(this.key);
    this.written = null;
    this.set({ status: this.base ? "saved" : "idle", message: null, kept: true });
  }
  private stopTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  private schedule(delay: number) {
    this.stopTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.running) void this.run(false);
    }, delay);
  }
  private run(leaving: boolean) {
    if (!this.dirty || this.state.conflict) return Promise.resolve();
    this.running = this.send(leaving).finally(() => {
      this.running = null;
      if (this.dirty && !this.failures && !this.refused && !this.state.conflict) {
        this.dirtySince = Date.now();
        this.schedule(SAVE_AFTER_MS);
      }
    });
    return this.running;
  }

  private async send(leaving: boolean) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = this.state.doc;
      const hash = noteHash(doc);
      this.sent = [...this.sent.filter((h) => h !== hash), hash].slice(-6);
      this.keep();
      const result = await this.transport.save({ base: this.base, doc }, { leaving }).catch((): SaveResult => ({ kind: "failed", retry: true }));
      if (result.kind === "saved") {
        this.adopt(result.updatedAt ? { doc, updatedAt: result.updatedAt } : null);
        this.failures = 0;
        if (noteHash(this.state.doc) === hash || (isEmptyDoc(this.state.doc) && !this.base)) return this.settle();
        this.keep();
        return this.set({ status: "saving", message: null });
      }
      if (result.kind === "failed") {
        const wait = RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)];
        this.refused = !result.retry;
        this.failures = result.retry ? this.failures + 1 : 0;
        this.set({ status: "unsaved", message: result.message ?? null });
        if (result.retry) this.schedule(wait);
        return;
      }
      const theirs = noteHash(cleanDoc(result.note.doc));
      if (theirs !== this.baseHash && !this.sent.includes(theirs)) {
        this.failures = 0;
        return this.set({ conflict: result.note, status: "unsaved", message: null });
      }
      // The same text as before, or a save of ours whose reply was lost: carry on from it.
      const sent = this.sent;
      this.adopt(result.note);
      this.sent = sent;
    }
    this.failures += 1;
    this.set({ status: "unsaved" });
    this.schedule(RETRY_MS[0]);
  }
}
