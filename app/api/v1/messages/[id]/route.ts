import { z } from "zod";
import { apiActor, failure, idSchema, jsonBody, response } from "@/lib/messaging/api";
import { editOrDeleteMessage } from "@/lib/messaging/queries";
type Context = { params: Promise<{ id: string }> };
const schema = z.object({ body: z.string().min(1).max(20000) }).strict();
export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await apiActor(request, true);
    const id = idSchema.parse((await context.params).id);
    const input = schema.parse(await jsonBody(request));
    return response(await editOrDeleteMessage(actor, id, input.body));
  } catch (error) { return failure(error); }
}
export async function DELETE(request: Request, context: Context) {
  try {
    const actor = await apiActor(request, true);
    const id = idSchema.parse((await context.params).id);
    return response(await editOrDeleteMessage(actor, id, null));
  } catch (error) { return failure(error); }
}
