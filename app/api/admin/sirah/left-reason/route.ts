import { NextResponse } from "next/server";
import { checkSirahOrigin, sirahResponseError, privateJson } from "@/lib/sirah/http";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { setSirahLeftReason, sirahLeftReasonSchema } from "@/services/sirah-left-reason.service";
import { SirahError } from "@/services/sirah-registration.service";

/**
 * Save why a student left: a type, a written reason or both (services/sirah-left-reason.service.ts).
 * Admin or Manager (canManageEnrolments). A staff note only.
 */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.canManageEnrolments)
      throw new SirahError("You are not authorised to record why a student left.", 401);
    const parsed = sirahLeftReasonSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        { error: "Choose a type or give a reason of 3 to 500 characters." },
        { status: 400 },
      );
    const { previous, ...result } = await setSirahLeftReason(parsed.data, access.actor.label);
    if (result.changed)
      await recordAdminAction(access.actor, {
        action: "LEFT_REASON_SAVED",
        targetType: "sirah_order",
        targetId: parsed.data.orderId,
        details: { reason: result.leftReason, leftType: result.leftType, previous },
      });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
