import { NextResponse } from "next/server";
import { requireFullAdmin } from "@/lib/auth/admin-actor";
import { listManualPaymentsForAdmin } from "@/services/payment.service";

export async function GET(request: Request) {
  const denied = await requireFullAdmin(request);
  if (denied instanceof Response) return denied;

  try {
    const rows = await listManualPaymentsForAdmin();
    return NextResponse.json({ rows });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load manual payments." },
      { status: 500 },
    );
  }
}
