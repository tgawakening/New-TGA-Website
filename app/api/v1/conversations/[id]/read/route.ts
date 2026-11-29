import { z } from "zod";
import { apiActor, failure, idSchema, jsonBody, response, sequenceSchema } from "@/lib/messaging/api";
import { markConversationRead } from "@/lib/messaging/messages";
const schema = z.object({ sequence: sequenceSchema }).strict();
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await apiActor(request, true);
    const id = idSchema.parse((await context.params).id);
    const input = schema.parse(await jsonBody(request));
    await markConversationRead(actor, id, BigInt(input.sequence));
    return response({ ok: true });
  } catch (error) { return failure(error); }
}
