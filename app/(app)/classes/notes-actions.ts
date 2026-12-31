"use server";

import { revalidatePath } from "next/cache";
import { getSessionIdentity } from "@/lib/auth/session";
import { verifyDirectUpload } from "@/lib/sirah/direct-upload";
import { enqueueTargetPreview } from "@/lib/files/preview-pipeline";
import { isId } from "@/lib/classwork/policy";
import { SirahError } from "@/services/sirah-registration.service";
import { deleteNoteFileObjects, NotesError, saveStudentNote, studentNote, type StudentNote } from "@/lib/notes/notes";

/* The student's own class notes. The identity comes from the server session
 * only; saveStudentNote re-checks that the class belongs to the student's
 * paid + active cohort, and every upload token must have been issued to this
 * student for this class ("note" purpose, scope = session id). */

export type SaveNoteState = { error?: string; savedAt?: string; note?: StudentNote | null };

export async function saveNote(_state: SaveNoteState, form: FormData): Promise<SaveNoteState> {
  const identity = await getSessionIdentity();
  if (!identity) return { error: "Please sign in again before saving your notes." };
  const sessionId = form.get("sessionId");
  if (!isId(sessionId)) return { error: "This class is not available." };
  try {
    const tokens = form.getAll("noteFileToken");
    if (tokens.length > 10 || tokens.some((t) => typeof t !== "string")) throw new NotesError("Choose up to 10 files.");
    const remove = form.getAll("removeFile").filter((v): v is string => typeof v === "string");
    const files = await Promise.all((tokens as string[]).map((token) => verifyDirectUpload(token, "note", sessionId, identity.id)));
    const result = await saveStudentNote(identity.id, sessionId, { body: form.get("body"), base: form.get("base"), add: files, remove });
    for (const fileId of result.addedIds) await enqueueTargetPreview("note-file", fileId).catch(() => undefined);
    if (result.removed.length) await deleteNoteFileObjects(result.removed);
  } catch (cause) {
    const known = cause instanceof NotesError || cause instanceof SirahError;
    return { error: known ? cause.message : "Your notes could not be saved. Your text is still here. Reload the page, then press Save notes again." };
  }
  revalidatePath(`/classes/${sessionId}`);
  revalidatePath(`/classes/recordings/${sessionId}`);
  return { savedAt: new Date().toISOString(), note: (await studentNote(identity.id, sessionId)) ?? null };
}
