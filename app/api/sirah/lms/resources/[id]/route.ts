import { getSessionIdentity } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { externalUrl } from "@/lib/external-origin";
import { resolveResourceFile } from "@/lib/lms/content";
import { presignDownload, presignDownloadAttachment, spacesConfigured } from "@/lib/sirah/spaces";
import { presignPrivateAttachment, presignResourceAttachment } from "@/lib/sirah/direct-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sirah/lms/resources/[id]
 * A PUBLISHED file resource, for a signed-in student who is paid + active in
 * its cohort: a redirect to a short-lived presigned GET. Nothing else ever
 * causes a signature; the bucket stays private.
 */
const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const to = (path: string) => externalUrl(path, request).toString();
  const user = await getSessionIdentity(request);
  if (!user) return new Response(null, { status: 302, headers: { ...NO_STORE, Location: to("/login") } });
  // A forced download only where the uploader allows it; otherwise the same
  // file is served inline (the setting removes the download, it is not DRM).
  const download =
    new URL(request.url).searchParams.get("download") === "1" &&
    ((await prisma.lmsResource.findUnique({ where: { id }, select: { downloadsAllowed: true } }))?.downloadsAllowed ?? false);
  const access = await resolveResourceFile(id, user.id, async (input) => {
    if (!spacesConfigured()) throw new Error("File storage is not configured.");
    return (download ? presignDownloadAttachment : presignDownload)(input);
  }, new Date(), download ? presignPrivateAttachment : presignResourceAttachment);
  if (access.kind === "denied") return new Response(null, { status: 302, headers: { ...NO_STORE, Location: to("/dashboard") } });
  if (access.kind !== "redirect") return new Response("Not found.", { status: 404, headers: NO_STORE });
  return new Response(null, { status: 302, headers: { ...NO_STORE, Location: access.url } });
}
