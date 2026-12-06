import { NextResponse } from "next/server";
import { isAllowedRequestOrigin } from "@/lib/request-origin";
import { requireFullAdmin } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { missionSupportAdminStatusSchema } from "@/lib/validations/mission-support";
import { adminUpdateMissionSupportDonation } from "@/services/mission-support.service";

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  const actor = await requireFullAdmin(request);
  if (actor instanceof Response) return actor;

  try {
    const json = await request.json();
    const parsed = missionSupportAdminStatusSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid mission support payload.", details: parsed.error.flatten() }, { status: 400 });
    }

    const result = await adminUpdateMissionSupportDonation(parsed.data);
    await recordAdminAction(actor, { action: `MISSION_SUPPORT_${parsed.data.action}`, targetType: "mission_support_donation", targetId: parsed.data.donationId, details: parsed.data.note ? { note: parsed.data.note } : undefined });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not update mission support donation." },
      { status: 500 },
    );
  }
}
