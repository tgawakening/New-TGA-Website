import { messageFilePayload } from "@/lib/majlis/attachments";
import { FileStorageNotConfigured } from "@/lib/files/storage";
import { NO_STORE } from "@/lib/majlis/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/majlis/files/{id}/preview-url: a shared file for the viewer. The
 * member must be able to read the message's conversation (checked first). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const payload = await messageFilePayload((await params).id);
    if (!payload) return Response.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
    return Response.json(payload, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof FileStorageNotConfigured) return Response.json({ error: "File storage is not configured." }, { status: 503, headers: NO_STORE });
    console.error("[majlis] preview-url failed", error instanceof Error ? error.name : "error");
    return Response.json({ error: "The preview could not be loaded." }, { status: 500, headers: NO_STORE });
  }
}
