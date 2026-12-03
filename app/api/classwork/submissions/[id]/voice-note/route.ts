import { currentReviewer } from "@/lib/classwork/policy";
import { addVoiceNote, ClassworkError, VOICE_NOTE_MAX_BYTES } from "@/lib/classwork/review";
import { FileStorageNotConfigured } from "@/lib/files/storage";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/classwork/submissions/{id}/voice-note (multipart: audio, durationMs).
 * Reviewers of the submission only; the container is checked from the bytes. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers });
  const declared = Number(request.headers.get("content-length"));
  if (declared > VOICE_NOTE_MAX_BYTES + 64 * 1024) return Response.json({ error: "That recording is too large." }, { status: 413, headers });
  try {
    const form = await request.formData();
    const audio = form.get("audio");
    if (!(audio instanceof Blob) || audio.size > VOICE_NOTE_MAX_BYTES) return Response.json({ error: "That recording is too large." }, { status: 413, headers });
    const note = await addVoiceNote(await currentReviewer(), (await params).id, new Uint8Array(await audio.arrayBuffer()), Number(form.get("durationMs")));
    return Response.json({ id: note.id }, { status: 201, headers });
  } catch (error) {
    if (error instanceof ClassworkError) return Response.json({ error: error.message }, { status: 400, headers });
    if (error instanceof FileStorageNotConfigured) return Response.json({ error: "File storage is not configured." }, { status: 503, headers });
    console.error("[classwork] voice note failed", error instanceof Error ? error.name : "error");
    return Response.json({ error: "The voice note could not be saved." }, { status: 500, headers });
  }
}
