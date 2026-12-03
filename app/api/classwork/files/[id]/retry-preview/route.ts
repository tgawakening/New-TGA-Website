import { submissionFileReviewer } from "@/lib/classwork/files";
import { retryTargetPreview } from "@/lib/files/preview-pipeline";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/classwork/files/{id}/retry-preview: reviewers of the submission only. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers });
  const { id } = await params;
  if (!(await submissionFileReviewer(id))) return Response.json({ error: "Not found." }, { status: 404, headers });
  const queued = await retryTargetPreview("task-file", id);
  return Response.json({ queued }, { status: queued ? 202 : 409, headers });
}
