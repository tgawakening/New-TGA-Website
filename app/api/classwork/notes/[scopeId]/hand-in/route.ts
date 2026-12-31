import { z } from "zod";
import { isId } from "@/lib/classwork/policy";
import { handInNote } from "@/lib/notes/hand-in";
import { noteJson, noteRoute } from "@/lib/notes/http";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({ taskId: z.string().refine(isId), base: z.string().min(1).max(40) });

/** POST: hand in the student's own note for this class's notes task, as a PDF. */
export const POST = (request: Request, { params }: { params: Promise<{ scopeId: string }> }) =>
  noteRoute(request, params, async (student, scopeId) => {
    const parsed = Input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return noteJson({ error: "These notes could not be handed in." }, 400);
    await handInNote(student, scopeId, parsed.data, await viewerTimeZone());
    return noteJson({ submittedAt: new Date().toISOString() });
  });
