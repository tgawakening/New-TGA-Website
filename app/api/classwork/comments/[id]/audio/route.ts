import { currentViewer } from "@/lib/classwork/policy";
import { voiceNoteUrl } from "@/lib/classwork/review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/classwork/comments/{id}/audio: a voice note, after the thread's
 * visibility rules (a student hears it only once feedback is released). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  const url = await voiceNoteUrl(await currentViewer(), (await params).id);
  if (!url) return new Response(null, { status: 404, headers });
  return new Response(null, { status: 302, headers: { ...headers, Location: url } });
}
