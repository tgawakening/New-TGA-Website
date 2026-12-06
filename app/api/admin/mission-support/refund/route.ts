import { NextResponse } from "next/server";
import { isAllowedRequestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { requireAdminAccess } from "@/lib/auth/admin";
import { envSuperAdminActor } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { refundMissionPayment } from "@/services/mission-support-stripe.service";

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  // Refunds stay with the env Super Admin only (a delegated Admin is refused).
  const unauthorized = requireAdminAccess(request);
  if (unauthorized) return unauthorized;
  const actor = (await envSuperAdminActor(request))!;
  try {
    const parsed = z.object({ paymentId: z.string().min(1), requestId: z.uuid(), amountPence: z.number().int().positive().optional() }).safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid refund request." }, { status: 400 });
    const result = await refundMissionPayment(parsed.data.paymentId, parsed.data.requestId, parsed.data.amountPence);
    await recordAdminAction(actor, { action: "MISSION_SUPPORT_REFUND", targetType: "payment", targetId: parsed.data.paymentId, details: { requestId: parsed.data.requestId, amountPence: parsed.data.amountPence ?? null } });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ error: "The refund could not be requested. Check the payment in Stripe before retrying." }, { status: 400 });
  }
}
