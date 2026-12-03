import { messageFileThumbnail } from "@/lib/majlis/attachments";
import { NO_STORE } from "@/lib/majlis/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/majlis/files/{id}/thumbnail: the same policy, then a short-lived signed thumbnail. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const url = await messageFileThumbnail((await params).id);
    if (!url) return new Response(null, { status: 404, headers: NO_STORE });
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: url } });
  } catch {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
}
