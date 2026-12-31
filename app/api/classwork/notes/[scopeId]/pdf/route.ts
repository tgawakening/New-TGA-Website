import { downloadNote } from "@/lib/notes/hand-in";
import { noteRoute } from "@/lib/notes/http";
import { contentDisposition } from "@/lib/sirah/spaces";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: the student's own note as a PDF. */
export const GET = (request: Request, { params }: { params: Promise<{ scopeId: string }> }) =>
  noteRoute(request, params, async (student, scopeId) => {
    const { filename, bytes } = await downloadNote(student, scopeId, await viewerTimeZone());
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition(filename, false), "Cache-Control": "private, no-store" } });
  });
