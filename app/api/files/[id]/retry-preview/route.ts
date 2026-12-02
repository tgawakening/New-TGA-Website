import { canViewFile, isManager } from "@/lib/files/access";
import { retryPreview } from "@/lib/files/preview-pipeline";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/files/{id}/retry-preview: staff and the session host only.
 * Re-queues a failed preview; the work runs after the response. */
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const { id } = await params;
  const access = await canViewFile(id, request);
  if (!access.ok || !isManager(access.role)) return Response.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
  const queued = await retryPreview(id);
  return Response.json({ queued }, { status: queued ? 202 : 409, headers: NO_STORE });
}
