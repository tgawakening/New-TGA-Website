import { currentViewer } from "@/lib/classwork/policy";
import { markedCopy } from "@/lib/classwork/marked-copy";
import { contentDisposition } from "@/lib/sirah/spaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/classwork/files/{id}/marked: the submitted file with its review
 * marks flattened on, made on demand. Only someone who may already view the
 * submission gets it (checked in markedCopy before any file is read). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
  try {
    const result = await markedCopy(await currentViewer(), (await params).id);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers });
    return new Response(Buffer.from(result.bytes), {
      status: 200,
      headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": contentDisposition(result.filename, false), "Content-Length": String(result.bytes.length) },
    });
  } catch (error) {
    console.error("[classwork] marked copy failed", error instanceof Error ? error.name : "error");
    return Response.json({ error: "The marked copy could not be made. Please try again." }, { status: 500, headers });
  }
}
