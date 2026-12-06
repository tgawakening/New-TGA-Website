import { z } from "zod";
import {
  checkSirahOrigin,
  sirahAdmin,
  sirahFullAdmin,
  privateJson,
  sirahResponseError,
} from "@/lib/sirah/http";
import {
  publicSirahCohort,
  updateSirahCohort,
} from "@/services/sirah-cohort.service";
import { SirahError } from "@/services/sirah-registration.service";
import { recordAdminAction } from "@/lib/audit/admin-log";
export async function GET(request: Request) {
  try {
    await sirahAdmin(request);
    return privateJson(await publicSirahCohort());
  } catch (error) {
    return sirahResponseError(error);
  }
}
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const actor = await sirahFullAdmin(request);
    const input = z
      .object({
        revision: z.number().int().nonnegative(),
        commencementDate: z.string().date().nullable(),
        ownerConfirmed: z.boolean(),
        sourceReference: z.string().trim().min(3).max(190).optional(),
        reason: z.string().trim().min(10).max(1000),
      })
      .strict()
      .safeParse(await request.json());
    if (!input.success)
      throw new SirahError(
        "Check the date, confirmation reference and reason.",
      );
    const result = await updateSirahCohort(input.data, actor.label);
    await recordAdminAction(actor, { action: "COHORT_SCHEDULE_UPDATED", targetType: "sirah_cohort", targetId: "current", details: { commencementDate: input.data.commencementDate, ownerConfirmed: input.data.ownerConfirmed, reason: input.data.reason } });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
