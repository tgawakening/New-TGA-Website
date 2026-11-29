import { apiActor, failure, idSchema, response } from "@/lib/messaging/api";
import { completeAttachment } from "@/lib/messaging/attachments";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { const actor = await apiActor(request, true); return response(await completeAttachment(actor, idSchema.parse((await params).id))); }
  catch (error) { return failure(error); }
}
