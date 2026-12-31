import { cleanDoc, docFromText, isEmptyDoc, noteHash, type NoteDoc } from "./doc";

/* Unsaved class notes, kept on the student's own device as they type, so a
 * reload, an update, a new deploy or the phone discarding the app loses
 * nothing. Client-safe and pure apart from localStorage, which may be missing,
 * blocked or full: every access is guarded. */

/** `base`: updatedAt of the saved note the draft was started from, "" if none.
 * `sent`: fingerprints of versions sent to the server with no answer yet. */
export type NoteDraft = { doc: NoteDoc; base: string; sent: string[] };

export const noteDraftKey = (userId: string, sessionId: string) => `tga-class-note-draft:${userId}:${sessionId}`;

export function readNoteDraft(key: string): NoteDraft | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (!value || typeof value !== "object") return null;
    const { body, base, doc, sent } = value as Record<string, unknown>;
    if (typeof base !== "string") return null;
    const hashes = Array.isArray(sent) ? sent.filter((s): s is string => typeof s === "string") : [];
    if (doc && typeof doc === "object") return { doc: cleanDoc(doc), base, sent: hashes };
    // A draft from before formatting was added: plain text.
    return typeof body === "string" ? { doc: docFromText(body), base, sent: [] } : null;
  } catch {
    return null;
  }
}

/** What was stored, or null when this device could not keep the draft. */
export function writeNoteDraft(key: string, draft: NoteDraft): string | null {
  try {
    const value = JSON.stringify(draft);
    window.localStorage.setItem(key, value);
    return value;
  } catch {
    return null;
  }
}

/** Removes the draft; with `only`, just when it is still the one written here
 * (another tab may have written a newer one since). */
export function clearNoteDraft(key: string, only?: string | null) {
  try {
    if (only && window.localStorage.getItem(key) !== only) return;
    window.localStorage.removeItem(key);
  } catch {
    /* Nothing was stored. */
  }
}

/**
 * What to do with a stored draft when the page loads:
 *   none     no draft, or it says the same as the saved note
 *   restore  continue it: the saved note is the one it was started from, or a
 *            version this draft had already sent
 *   choose   the note was changed since (another tab or device), so the student
 *            picks; the draft never replaces the newer note by itself
 */
export function noteDraftOnLoad(draft: NoteDraft | null, note: { doc: NoteDoc; updatedAt: string } | null): "none" | "restore" | "choose" {
  if (!draft) return "none";
  if (!note) return isEmptyDoc(draft.doc) ? "none" : "restore";
  const saved = noteHash(note.doc);
  if (noteHash(draft.doc) === saved) return "none";
  if (draft.base === note.updatedAt || draft.sent.includes(saved)) return "restore";
  return isEmptyDoc(draft.doc) ? "none" : "choose";
}
