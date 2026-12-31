import { NextResponse } from "next/server";
import { checkSirahOrigin, sirahResponseError, privateJson } from "@/lib/sirah/http";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { refreshRegisterSheet } from "@/lib/sirah/register-sheet-refresh";
import { convertSirahStudent, sirahConversionSchema } from "@/services/sirah-conversion.service";
import { SirahError } from "@/services/sirah-registration.service";

/**
 * Move a student between paying and a full scholarship
 * (services/sirah-conversion.service.ts). Super Admin and Admin only.
 */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.fullStudentAccess)
      throw new SirahError("You are not authorised to convert a student.", 401);
    const parsed = sirahConversionSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        { error: "Check the fee and method, and give a reason (at least 3 characters)." },
        { status: 400 },
      );
    const result = await convertSirahStudent(parsed.data, access.actor.label);
    await recordAdminAction(access.actor, {
      action: result.to === "SCHOLARSHIP" ? "CONVERTED_TO_SCHOLARSHIP" : "CONVERTED_TO_PAYING",
      targetType: "sirah_order",
      targetId: parsed.data.orderId,
      details: { reason: parsed.data.reason, feeMinor: result.feeMinor, currency: result.currency, cardStopped: result.cardStopped },
    });
    refreshRegisterSheet();
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
