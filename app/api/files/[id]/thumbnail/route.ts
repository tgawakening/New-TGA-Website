import { canViewFile } from "@/lib/files/access";
import { thumbnailUrl } from "@/lib/files/preview-payload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/files/{id}/thumbnail: the same access check, then a redirect to a
 * short-lived signed first-page thumbnail. 404 when there is none yet. */
const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await canViewFile(id, request);
  if (!access.ok) return new Response(null, { status: 404, headers: NO_STORE });
  try {
    const url = await thumbnailUrl(access.row);
    if (!url) return new Response(null, { status: 404, headers: NO_STORE });
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: url } });
  } catch {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
}
