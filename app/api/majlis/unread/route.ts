import { requireMember } from "@/lib/majlis/access";
import { majlisErrorResponse, NO_STORE } from "@/lib/majlis/http";
import { unreadTotal } from "@/lib/majlis/messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/majlis/unread: the signed-in member's unread total for the nav
 * badge. A non-member simply gets 0 (the Majlis item leads to an explanation). */
export async function GET() {
  const actor = await requireMember();
  if (!actor) return Response.json({ unread: 0 }, { headers: NO_STORE });
  try {
    return Response.json({ unread: await unreadTotal(actor) }, { headers: NO_STORE });
  } catch (error) {
    return majlisErrorResponse(error, "unread");
  }
}
