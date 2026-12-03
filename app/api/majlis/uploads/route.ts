import { z } from "zod";
import { requireMember } from "@/lib/majlis/access";
import { createUpload } from "@/lib/majlis/attachments";
import { majlisErrorResponse, NO_STORE, notMember } from "@/lib/majlis/http";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ conversationId: z.string().min(1).max(191), filename: z.string().min(1).max(255), contentType: z.string().min(1).max(191), size: z.number().int().positive() });

/** POST /api/majlis/uploads: a presigned upload for a file to share in a conversation the member may post in. */
export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const actor = await requireMember();
  if (!actor) return notMember();
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid upload." }, { status: 400, headers: NO_STORE });
  try {
    return Response.json(await createUpload(actor, body.data), { headers: NO_STORE });
  } catch (error) {
    return majlisErrorResponse(error, "upload");
  }
}
