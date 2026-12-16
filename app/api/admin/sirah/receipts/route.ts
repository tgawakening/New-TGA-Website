import { taskAdminRole } from "@/lib/lms/task-admin-access";
import { checkSirahOrigin, privateJson, sirahFullStudentStaff, sirahResponseError } from "@/lib/sirah/http";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { attachAdminSirahReceipt } from "@/services/sirah-receipts.service";
import { SirahError } from "@/services/sirah-registration.service";

export const runtime = "nodejs";

/** Staff attach a receipt received outside the site (WhatsApp, email). Super Admin or Admin only. */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    if (!await taskAdminRole()) throw new SirahError("Admin access is required.", 403);
    // Super Admin or Admin; Managers and every other role are refused here.
    const staff = await sirahFullStudentStaff(request);
    const body = await request.json().catch(() => null) as { id?: unknown; uploadToken?: unknown; note?: unknown } | null;
    const id = body?.id, token = body?.uploadToken, note = body?.note;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,191}$/.test(id) || typeof token !== "string" || token.length > 8192)
      throw new SirahError("Choose an uploaded receipt.");
    if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 500))
      throw new SirahError("Keep the note under 500 characters.");
    const result = await attachAdminSirahReceipt(id, token, staff.label, typeof note === "string" ? note : undefined);
    await recordAdminAction(staff, { action: "RECEIPT_ATTACHED", targetType: "sirah_order", targetId: id });
    return privateJson(result);
  } catch (error) { return sirahResponseError(error); }
}
