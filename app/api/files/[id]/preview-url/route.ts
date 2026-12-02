import { canViewFile } from "@/lib/files/access";
import { previewPayload } from "@/lib/files/preview-payload";
import { FileStorageNotConfigured } from "@/lib/files/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/files/{id}/preview-url
 * canViewFile runs FIRST (the existing staff / host / enrolment rules); only
 * then is anything signed. Returns JSON with a 10-minute presigned GET that
 * displays inline (the converted PDF for Office files, else the original),
 * and a separate attachment link only when downloads are allowed. Never a
 * public URL, never a storage key. While the preview is PENDING the viewer
 * polls this endpoint.
 */
const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await canViewFile(id, request);
  if (!access.ok)
    return Response.json({ error: access.reason === "login" ? "Sign in to view this file." : "Not found." }, { status: access.reason === "login" ? 401 : 404, headers: NO_STORE });
  try {
    return Response.json(await previewPayload(access.row, access.role), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof FileStorageNotConfigured) return Response.json({ error: "File storage is not configured." }, { status: 503, headers: NO_STORE });
    console.error("[file-preview] preview-url failed", error instanceof Error ? error.name : "error");
    return Response.json({ error: "The preview could not be loaded." }, { status: 500, headers: NO_STORE });
  }
}
