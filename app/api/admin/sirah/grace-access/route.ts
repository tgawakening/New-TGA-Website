import { NextResponse } from "next/server";
import { checkSirahOrigin, sirahResponseError, privateJson } from "@/lib/sirah/http";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { refreshRegisterSheet } from "@/lib/sirah/register-sheet-refresh";
import { setSirahGraceAccess, sirahGraceAccessSchema } from "@/services/sirah-grace-access.service";
import { SirahError } from "@/services/sirah-registration.service";

/**
 * Grant or clear "pay later" LMS access (services/sirah-grace-access.service.ts).
 * Admin or Manager (canManageEnrolments). Access only: no billing effect.
 */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.canManageEnrolments)
      throw new SirahError("You are not authorised to change course access.", 401);
    const parsed = sirahGraceAccessSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        { error: "Choose a date and give a reason (at least 3 characters)." },
        { status: 400 },
      );
    const result = await setSirahGraceAccess(parsed.data, access.actor.label);
    if (result.changed) {
      await recordAdminAction(access.actor, {
        action: parsed.data.action === "GRANT" ? "GRACE_ACCESS_GRANTED" : "GRACE_ACCESS_REVOKED",
        targetType: "sirah_order",
        targetId: parsed.data.orderId,
        details: parsed.data.action === "GRANT" ? { until: result.graceAccessUntil?.toISOString(), reason: parsed.data.reason } : {},
      });
      refreshRegisterSheet();
    }
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
