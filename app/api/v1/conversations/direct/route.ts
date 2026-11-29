import { z } from "zod";
import { apiActor, failure, idSchema, jsonBody, response } from "@/lib/messaging/api";
import { authorizeDirect } from "@/lib/messaging/access";
import { createDirectConversation } from "@/lib/messaging/conversations";
import { MessagingError } from "@/lib/messaging/messages";
const schema = z.object({ cohort: idSchema, studentId: idSchema, staffUserId: idSchema.nullable() }).strict();
export async function POST(request: Request) {
  try {
    const actor = await apiActor(request, true);
    const result = await createDirectConversation(actor, schema.parse(await jsonBody(request)));
    if (!await authorizeDirect(actor, result.id)) throw new MessagingError("Conversation not found.", 404);
    return response(result);
  } catch (error) { return failure(error); }
}
