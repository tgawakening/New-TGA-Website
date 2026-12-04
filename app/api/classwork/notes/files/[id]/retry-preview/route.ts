import { retryNoteFile } from "@/lib/notes/notes";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/classwork/notes/files/{id}/retry-preview: anyone who may view the file. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers });
  const queued = await retryNoteFile((await params).id);
  return Response.json({ queued }, { status: queued ? 202 : 404, headers });
}
