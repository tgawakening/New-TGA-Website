import { currentSponsor } from "@/lib/sponsor/policy";
import { sponsorVoiceNoteUrl } from "@/lib/sponsor/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sponsor/comments/{id}/audio: a released voice note on a sponsored student's work. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  const sponsor = await currentSponsor();
  const url = await sponsorVoiceNoteUrl(sponsor?.userId ?? null, (await params).id);
  if (!url) return new Response(null, { status: 404, headers });
  return new Response(null, { status: 302, headers: { ...headers, Location: url } });
}
