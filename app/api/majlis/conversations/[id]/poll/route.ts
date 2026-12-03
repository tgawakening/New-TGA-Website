import { requireMember } from "@/lib/majlis/access";
import { majlisErrorResponse, NO_STORE, notMember } from "@/lib/majlis/http";
import { pollConversation } from "@/lib/majlis/messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/majlis/conversations/{id}/poll?since=ISO: short polling (every few
 * seconds). requireMember + authorizeConversation run before anything is read. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  if (!actor) return notMember();
  const since = new Date(new URL(request.url).searchParams.get("since") ?? "");
  try {
    const result = await pollConversation(actor, (await params).id, Number.isNaN(since.getTime()) ? new Date(Date.now() - 60_000) : since);
    return Response.json(result, { headers: NO_STORE });
  } catch (error) {
    return majlisErrorResponse(error, "poll");
  }
}
