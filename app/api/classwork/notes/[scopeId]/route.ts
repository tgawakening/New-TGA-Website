import { z } from "zod";
import { MAX_NOTE_JSON } from "@/lib/notes/doc";
import { noteJson, noteRoute } from "@/lib/notes/http";
import { NotesError, saveNoteDoc, studentNote } from "@/lib/notes/notes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ scopeId: string }> };

const Save = z.object({ base: z.string().max(40), doc: z.object({ type: z.literal("doc"), content: z.array(z.unknown()) }) });

/** GET /api/classwork/notes/{class or recording id}: the signed-in student's own note. */
export const GET = (request: Request, { params }: Context) =>
  noteRoute(request, params, async (student, scopeId) => {
    const note = await studentNote(student.id, scopeId);
    return note === undefined ? noteJson({ error: "This class is not available." }, 404) : noteJson({ note });
  });

/** PUT: autosave. 409 with the newer note when it changed since `base`. */
export const PUT = (request: Request, { params }: Context) =>
  noteRoute(request, params, async (student, scopeId) => {
    const text = await request.text();
    if (text.length > MAX_NOTE_JSON + 1000) throw new NotesError("These notes are too long to save.");
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* Refused below. */
    }
    const parsed = Save.safeParse(body);
    if (!parsed.success) return noteJson({ error: "These notes could not be read." }, 400);
    return noteJson({ updatedAt: await saveNoteDoc(student.id, scopeId, parsed.data) });
  });
