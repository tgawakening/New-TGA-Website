import { z } from "zod";
import { apiActor, failure, idSchema, jsonBody, response } from "@/lib/messaging/api";
import { createAttachmentUpload } from "@/lib/messaging/attachments";
const schema = z.object({ conversationId: idSchema, filename: z.string().min(1).max(255), contentType: z.string().min(1).max(191), size: z.number().int().positive() }).strict();
export async function POST(request: Request) {
  try { const actor = await apiActor(request, true); return response(await createAttachmentUpload(actor, schema.parse(await jsonBody(request))), 201); }
  catch (error) { return failure(error); }
}
