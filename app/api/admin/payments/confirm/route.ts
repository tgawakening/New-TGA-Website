import { NextResponse } from "next/server";
import { requireFullAdmin } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { adminConfirmSchema } from "@/lib/validations/payment";
import { adminConfirmManualPayment } from "@/services/payment.service";

export async function POST(request: Request) {
  const actor = await requireFullAdmin(request);
  if (actor instanceof Response) return actor;

  try {
    const json = await request.json();
    const parsed = adminConfirmSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid payload.", details: parsed.error.flatten() }, { status: 400 });
    }

    const result = await adminConfirmManualPayment({
      paymentId: parsed.data.paymentId,
      approve: parsed.data.approve,
      note: parsed.data.note,
    });
    await recordAdminAction(actor, { action: parsed.data.approve ? "MANUAL_PAYMENT_APPROVED" : "MANUAL_PAYMENT_REJECTED", targetType: "payment", targetId: parsed.data.paymentId, details: parsed.data.note ? { note: parsed.data.note } : undefined });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Manual payment confirmation error." },
      { status: 500 },
    );
  }
}
