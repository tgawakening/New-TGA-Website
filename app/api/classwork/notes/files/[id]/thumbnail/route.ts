import { noteFileThumbnail } from "@/lib/notes/notes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

/** GET /api/classwork/notes/files/{id}/thumbnail: the same check, then a short-lived signed thumbnail. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const url = await noteFileThumbnail((await params).id);
    if (!url) return new Response(null, { status: 404, headers: NO_STORE });
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: url } });
  } catch {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
}
