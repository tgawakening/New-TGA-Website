import { z } from "zod";
import { enqueueTargetPreview } from "@/lib/files/preview-pipeline";
import { noteJson, noteRoute } from "@/lib/notes/http";
import { deleteNoteFileObjects, saveNoteFiles, studentNote } from "@/lib/notes/notes";
import { verifyDirectUpload } from "@/lib/sirah/direct-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({ add: z.array(z.string().max(8192)).max(10), remove: z.array(z.string().max(191)).max(10) });

/** POST: add uploaded files to the student's own note, or remove some. Every
 * upload token must have been issued to this student for this class. */
export const POST = (request: Request, { params }: { params: Promise<{ scopeId: string }> }) =>
  noteRoute(request, params, async (student, scopeId) => {
    const parsed = Input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return noteJson({ error: "Choose up to 10 files." }, 400);
    const add = await Promise.all(parsed.data.add.map((token) => verifyDirectUpload(token, "note", scopeId, student.id)));
    const { addedIds, removed } = await saveNoteFiles(student.id, scopeId, { add, remove: parsed.data.remove });
    for (const id of addedIds) await enqueueTargetPreview("note-file", id).catch(() => undefined);
    if (removed.length) await deleteNoteFileObjects(removed);
    return noteJson({ note: (await studentNote(student.id, scopeId)) ?? null });
  });
