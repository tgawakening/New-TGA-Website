import { requireMember } from "@/lib/majlis/access";
import { majlisErrorResponse, NO_STORE, notMember } from "@/lib/majlis/http";
import { earlierMessages } from "@/lib/majlis/messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/majlis/conversations/{id}/earlier?before=SEQ: the page before a position. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  if (!actor) return notMember();
  try {
    const before = Number(new URL(request.url).searchParams.get("before"));
    return Response.json(await earlierMessages(actor, (await params).id, before), { headers: NO_STORE });
  } catch (error) {
    return majlisErrorResponse(error, "earlier");
  }
}
