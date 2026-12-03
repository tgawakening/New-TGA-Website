import { requireMember } from "@/lib/majlis/access";
import { completeUpload } from "@/lib/majlis/attachments";
import { majlisErrorResponse, NO_STORE, notMember } from "@/lib/majlis/http";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/majlis/uploads/{id}/complete: verify the uploaded object and seal it. Uploader only. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const actor = await requireMember();
  if (!actor) return notMember();
  try {
    return Response.json(await completeUpload(actor, (await params).id), { headers: NO_STORE });
  } catch (error) {
    return majlisErrorResponse(error, "complete upload");
  }
}
