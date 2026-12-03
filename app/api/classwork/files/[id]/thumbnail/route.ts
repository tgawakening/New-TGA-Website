import { submissionThumbnailUrl } from "@/lib/classwork/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

/** GET /api/classwork/files/{id}/thumbnail: the same policy, then a short-lived signed thumbnail. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const url = await submissionThumbnailUrl((await params).id);
    if (!url) return new Response(null, { status: 404, headers: NO_STORE });
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: url } });
  } catch {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
}
