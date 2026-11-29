import { z } from "zod";
import { apiActor, failure, idSchema, jsonBody, limitSchema, response, sequenceSchema } from "@/lib/messaging/api";
import { getMessages } from "@/lib/messaging/queries";
import { sendDirectMessage } from "@/lib/messaging/messages";
type Context = { params: Promise<{ id: string }> };
const sendSchema = z.object({ clientMessageId: idSchema, body: z.string().max(20000), attachmentIds: z.array(idSchema).max(10).optional() }).strict();
export async function GET(request: Request, context: Context) {
  try {
    const actor = await apiActor(request);
    const id = idSchema.parse((await context.params).id);
    const query = new URL(request.url).searchParams;
    if (query.has("before") && query.has("after")) return response({ error: "Choose before or after." }, 400);
    const before = query.has("before") ? BigInt(sequenceSchema.parse(query.get("before"))) : undefined;
    const after = query.has("after") ? BigInt(sequenceSchema.parse(query.get("after"))) : undefined;
    const limit = limitSchema.parse(query.get("limit") ?? undefined);
    return response(await getMessages(actor, id, { before, after, limit }));
  } catch (error) { return failure(error); }
}
export async function POST(request: Request, context: Context) {
  try {
    const actor = await apiActor(request, true);
    const id = idSchema.parse((await context.params).id);
    const input = sendSchema.parse(await jsonBody(request));
    const message = await sendDirectMessage(actor, { conversationId: id, ...input });
    return response({ id: message.id, conversationId: message.conversationId, sequence: message.sequence.toString(), createdAt: message.createdAt });
  } catch (error) { return failure(error); }
}
