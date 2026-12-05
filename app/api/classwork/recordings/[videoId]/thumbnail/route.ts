import { getSessionIdentity } from "@/lib/auth/session";
import { isBunnyVideoId, signedBunnyThumbnailSource } from "@/lib/lms/bunny";
import { studentMayViewBunnyVideo } from "@/lib/lms/external-recordings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 5 * 1024 * 1024;

/** No body and no detail: the card's image fails and the branded placeholder shows. */
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * GET /api/classwork/recordings/[videoId]/thumbnail
 * A signed-in student who may watch a published recording of this Bunny video
 * gets its poster image. The CDN URL is token-signed and fetched here, on the
 * server, so the token never reaches the browser. Anything else is a bare 404.
 */
export async function GET(request: Request, { params }: { params: Promise<{ videoId: string }> }) {
  const { videoId: raw } = await params;
  if (!isBunnyVideoId(raw)) return notFound();
  const videoId = raw.toLowerCase();

  const user = await getSessionIdentity(request);
  if (!user) return notFound();

  try {
    if (!(await studentMayViewBunnyVideo(user.id, videoId))) return notFound();
    const source = signedBunnyThumbnailSource(videoId);
    if (!source) return notFound();
    const upstream = await fetch(source, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
    if (upstream.status !== 200) return notFound();
    const type = upstream.headers.get("content-type") ?? "";
    if (type && !type.toLowerCase().startsWith("image/")) return notFound();
    const body = await upstream.arrayBuffer();
    if (!body.byteLength || body.byteLength > MAX_BYTES) return notFound();
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return notFound();
  }
}
