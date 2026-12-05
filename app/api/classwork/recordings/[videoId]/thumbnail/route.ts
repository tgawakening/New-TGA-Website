import { getSessionIdentity } from "@/lib/auth/session";
import { fetchBunnyThumbnail, isBunnyVideoId } from "@/lib/lms/bunny";
import { studentMayViewBunnyVideo } from "@/lib/lms/external-recordings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const image = await fetchBunnyThumbnail(videoId);
    if (!image) return notFound();
    return new Response(image, {
      status: 200,
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return notFound();
  }
}
