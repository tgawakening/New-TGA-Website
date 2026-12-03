import { retryMessageFile } from "@/lib/majlis/attachments";
import { NO_STORE } from "@/lib/majlis/http";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/majlis/files/{id}/retry-preview: the uploader or a moderator. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const queued = await retryMessageFile((await params).id);
  return Response.json({ queued }, { status: queued ? 202 : 404, headers: NO_STORE });
}
