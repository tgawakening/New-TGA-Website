import { currentSponsor } from "@/lib/sponsor/policy";
import { sponsorFilePayload } from "@/lib/sponsor/dashboard";
import { FileStorageNotConfigured } from "@/lib/files/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

/** GET /api/sponsor/files/{id}/preview-url: a sponsored student's submitted
 * file, read-only (no download). canViewSponsoredProgress runs before
 * anything is signed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const sponsor = await currentSponsor();
    const payload = await sponsorFilePayload(sponsor?.userId ?? null, (await params).id);
    if (!payload) return Response.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
    return Response.json(payload, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof FileStorageNotConfigured) return Response.json({ error: "File storage is not configured." }, { status: 503, headers: NO_STORE });
    console.error("[sponsor] preview-url failed", error instanceof Error ? error.name : "error");
    return Response.json({ error: "The preview could not be loaded." }, { status: 500, headers: NO_STORE });
  }
}
