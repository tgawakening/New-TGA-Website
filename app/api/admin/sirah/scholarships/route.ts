import { sirahReadAccess, checkSirahOrigin, privateJson, sirahResponseError } from "@/lib/sirah/http";
import { listSirahScholarships, approveSirahScholarship } from "@/services/sirah-scholarship-admin.service";
import { freeWarriorReviewSchema } from "@/lib/validations/free-warrior";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { SirahError } from "@/services/sirah-registration.service";
import { z } from "zod";

export async function GET(request: Request) {
  try {
    await sirahReadAccess(request);
    return privateJson(await listSirahScholarships(new URL(request.url).searchParams));
  } catch (error) { return sirahResponseError(error); }
}

export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await sirahReadAccess(request);
    if (!access.canApproveScholarships) throw new SirahError("Scholarship approval permission is required.", 403);
    const input = freeWarriorReviewSchema.extend({ approve: z.literal(true) }).strict().safeParse(await request.json());
    if (!input.success) throw new SirahError("Choose a pending application and a review note of at most 500 characters.", 400);
    // Recorded on the application as the actor's email ("admin-api" for a token call).
    const actor = access.actor.email || "admin-api";
    const application = await approveSirahScholarship(input.data.applicationId, input.data.note, actor);
    await recordAdminAction(access.actor, { action: "SCHOLARSHIP_APPROVED", targetType: "scholarship_application", targetId: input.data.applicationId });
    return privateJson({ application });
  } catch (error) { return sirahResponseError(error); }
}
