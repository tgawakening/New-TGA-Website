import { z } from "zod";
import { apiActor, failure, idSchema, jsonBody, response } from "@/lib/messaging/api";
import { broadcastToStudents } from "@/lib/messaging/broadcast";
const schema = z.object({ requestKey: z.string().min(1).max(191), kind: z.enum(["REMINDER", "APPRECIATION"]), cohort: idSchema, taskId: idSchema, studentIds: z.array(idSchema).min(1).max(100), body: z.string().min(1).max(20000) }).strict();
export async function POST(request: Request) {
  try { const actor = await apiActor(request, true); return response(await broadcastToStudents(actor, schema.parse(await jsonBody(request))), 201); }
  catch (error) { return failure(error); }
}
