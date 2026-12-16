import { checkSirahOrigin, privateJson, sirahFullStudentStaff, sirahResponseError } from "@/lib/sirah/http";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { createBalanceLink } from "@/services/sirah-settlement.service";
import { SirahError } from "@/services/sirah-registration.service";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    // Balance payment links: full admins (Super Admin or Admin) only.
    const staff = await sirahFullStudentStaff(request);
    const body = await request.json();
    if (typeof body.id !== "string" || body.id.length > 191) throw new SirahError("Invalid registration.");
    if (body.amount !== undefined && (typeof body.amount !== "string" || body.amount.length > 20)) throw new SirahError("Invalid payment amount.");
    const result = await createBalanceLink(body.id, staff.label, undefined, body.amount || undefined);
    await recordAdminAction(staff, { action: "BALANCE_LINK_CREATED", targetType: "sirah_order", targetId: body.id, details: body.amount ? { amount: body.amount } : undefined });
    return privateJson(result);
  } catch (error) { return sirahResponseError(error); }
}
