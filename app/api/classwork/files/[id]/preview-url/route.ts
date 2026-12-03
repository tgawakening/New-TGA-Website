import { submissionFilePayload } from "@/lib/classwork/files";
import { FileStorageNotConfigured } from "@/lib/files/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/classwork/files/{id}/preview-url: a submitted file for the shared
 * viewer. canViewSubmission (the student who owns it, or a reviewer of it)
 * runs before anything is signed. Same contract as /api/files/{id}/preview-url. */
const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const payload = await submissionFilePayload((await params).id);
    if (!payload) return Response.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
    return Response.json(payload, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof FileStorageNotConfigured) return Response.json({ error: "File storage is not configured." }, { status: 503, headers: NO_STORE });
    console.error("[classwork] preview-url failed", error instanceof Error ? error.name : "error");
    return Response.json({ error: "The preview could not be loaded." }, { status: 500, headers: NO_STORE });
  }
}
