import { apiActor, failure, idSchema, limitSchema, response } from "@/lib/messaging/api";
import { listConversations } from "@/lib/messaging/queries";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const actor = await apiActor(request);
    const query = new URL(request.url).searchParams;
    const cursor = query.has("cursor") ? idSchema.parse(query.get("cursor")) : null;
    const limit = limitSchema.parse(query.get("limit") ?? undefined);
    return response(await listConversations(actor, cursor, limit));
  } catch (error) { return failure(error); }
}
