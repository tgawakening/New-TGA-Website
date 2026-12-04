import { noteFilePayload } from "@/lib/notes/notes";
import { FileStorageNotConfigured } from "@/lib/files/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/classwork/notes/files/{id}/preview-url: a file in a student's class
 * notes, for the shared viewer. noteFileAccess (the student who owns the note,
 * or staff / the class's teacher) runs before anything is signed. */
const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const payload = await noteFilePayload((await params).id);
    if (!payload) return Response.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
    return Response.json(payload, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof FileStorageNotConfigured) return Response.json({ error: "File storage is not configured." }, { status: 503, headers: NO_STORE });
    console.error("[notes] preview-url failed", error instanceof Error ? error.name : "error");
    return Response.json({ error: "The preview could not be loaded." }, { status: 500, headers: NO_STORE });
  }
}
