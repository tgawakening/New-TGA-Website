/* Unsaved class notes, kept on the student's own device while they type, so a
 * reload before Save (an app update, a new deploy, the phone discarding the
 * app) loses nothing. Client-safe and pure apart from localStorage, which may
 * be missing, blocked or full: every access is guarded. */

/** `base`: updatedAt of the saved note the text was started from, "" if none. */
export type NoteDraft = { body: string; base: string };
type Saved = { body: string; updatedAt: string } | null;
type SaveState = { error?: string; savedAt?: string };

export const noteDraftKey = (userId: string, sessionId: string) => `tga-class-note-draft:${userId}:${sessionId}`;

export function readNoteDraft(key: string): NoteDraft | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (!value || typeof value !== "object") return null;
    const { body, base } = value as Record<string, unknown>;
    return typeof body === "string" && typeof base === "string" ? { body, base } : null;
  } catch {
    return null;
  }
}

/** False when this device could not keep the draft. */
export function writeNoteDraft(key: string, draft: NoteDraft): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearNoteDraft(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* Nothing was stored. */
  }
}

/** As the server stores it (lib/notes/notes cleanBody). */
const clean = (body: string) => body.replace(/\r\n?/g, "\n").trim();

/**
 * What to do with a stored draft when the page loads:
 *   none     no draft, or it says the same as the saved note
 *   restore  continue it: the saved note has not changed since it was started
 *   choose   the note was saved again since (another tab or device), so the
 *            student picks; the draft never replaces the newer note by itself
 */
export function noteDraftOnLoad(draft: NoteDraft | null, note: Saved): "none" | "restore" | "choose" {
  if (!draft || clean(draft.body) === clean(note?.body ?? "")) return "none";
  if (!note || draft.base === note.updatedAt) return "restore";
  return clean(draft.body) ? "choose" : "none";
}

export const NOTE_SAVE_FAILED = "Your notes were not saved. Your text is still here. Check your internet connection, reload the page, then press Save notes again.";
export const NOTE_DRAFT_NOT_KEPT = "Copy your text before you reload: this device could not keep a draft.";
export const NOTE_FILES_AGAIN = "Files you added since the last save will need to be added again after a reload.";

/**
 * Runs the save action without ever throwing. A rejected call (offline, or a
 * server action that a new deploy replaced) would otherwise reach the error
 * page and take the editor with it. The draft is cleared only once the server
 * has confirmed the save.
 */
export async function saveKeepingDraft<S extends SaveState>(key: string, save: (state: S, form: FormData) => Promise<S>, state: S, form: FormData): Promise<S> {
  const typed = form.get("typed") === "1";
  const kept = !typed || writeNoteDraft(key, { body: String(form.get("body") ?? ""), base: String(form.get("base") ?? "") });
  let result: S | undefined;
  try {
    result = await save(state, form);
  } catch {
    /* Reported below. */
  }
  if (result?.savedAt && !result.error) {
    clearNoteDraft(key);
    return result;
  }
  const parts = [result?.error ?? NOTE_SAVE_FAILED];
  if (!kept) parts.push(NOTE_DRAFT_NOT_KEPT);
  if (form.getAll("noteFileToken").length) parts.push(NOTE_FILES_AGAIN);
  return { error: parts.join(" ") } as S;
}
