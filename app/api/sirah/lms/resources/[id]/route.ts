import { getSessionIdentity } from "@/lib/auth/session";
import { externalUrl } from "@/lib/external-origin";
import { resolveResourceFile } from "@/lib/lms/content";
import { presignDownload, spacesConfigured } from "@/lib/sirah/spaces";
import { presignResourceAttachment } from "@/lib/sirah/direct-upload";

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
  const access = await resolveResourceFile(id, user.id, async (input) => {
    if (!spacesConfigured()) throw new Error("File storage is not configured.");
    return presignDownload(input);
  }, new Date(), presignResourceAttachment);
  if (access.kind === "denied") return new Response(null, { status: 302, headers: { ...NO_STORE, Location: to("/dashboard") } });
  if (access.kind !== "redirect") return new Response("Not found.", { status: 404, headers: NO_STORE });
  return new Response(null, { status: 302, headers: { ...NO_STORE, Location: access.url } });
}
