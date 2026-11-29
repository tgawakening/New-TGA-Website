import { apiActor, failure, idSchema } from "@/lib/messaging/api";
import { attachmentDownload } from "@/lib/messaging/attachments";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { const actor = await apiActor(request); const url = await attachmentDownload(actor, idSchema.parse((await params).id)); return new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } }); }
  catch (error) { return failure(error); }
}
