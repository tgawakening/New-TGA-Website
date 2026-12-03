import { requireMember } from "@/lib/majlis/access";
import { majlisErrorResponse, NO_STORE, notMember } from "@/lib/majlis/http";
import { threadOf } from "@/lib/majlis/messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/majlis/threads/{messageId}: a top-level message and its replies. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  if (!actor) return notMember();
  try {
    return Response.json(await threadOf(actor, (await params).id), { headers: NO_STORE });
  } catch (error) {
    return majlisErrorResponse(error, "thread");
  }
}
