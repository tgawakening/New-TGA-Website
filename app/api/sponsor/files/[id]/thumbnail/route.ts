import { currentSponsor } from "@/lib/sponsor/policy";
import { sponsorFileThumbnail } from "@/lib/sponsor/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

/** GET /api/sponsor/files/{id}/thumbnail: the same sponsor policy, then a short-lived signed thumbnail. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const sponsor = await currentSponsor();
    const url = await sponsorFileThumbnail(sponsor?.userId ?? null, (await params).id);
    if (!url) return new Response(null, { status: 404, headers: NO_STORE });
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: url } });
  } catch {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
}
