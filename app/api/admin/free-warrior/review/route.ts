import { NextResponse } from "next/server";
import { requireFullAdmin } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { freeWarriorReviewSchema } from "@/lib/validations/free-warrior";
import { reviewFreeWarriorApplication } from "@/services/free-warrior.service";

export async function POST(request: Request) {
  const actor = await requireFullAdmin(request);
  if (actor instanceof Response) return actor;

  try {
    const json = await request.json();
    const parsed = freeWarriorReviewSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid payload.", details: parsed.error.flatten() }, { status: 400 });
    }

    const result = await reviewFreeWarriorApplication(parsed.data);
    await recordAdminAction(actor, { action: parsed.data.approve ? "FEE_WAIVER_APPROVED" : "FEE_WAIVER_REJECTED", targetType: "fee_waiver_application", targetId: parsed.data.applicationId });
    return NextResponse.json({ application: result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Fee Waiver review failed." },
      { status: 500 },
    );
  }
}
