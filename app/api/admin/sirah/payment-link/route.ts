import { checkSirahOrigin, privateJson, sirahFullStudentStaff, sirahResponseError } from "@/lib/sirah/http";
import { recordPaymentLinkSent } from "@/services/sirah-payment-link.service";
import { SirahError } from "@/services/sirah-registration.service";

/** Record that staff opened WhatsApp with a student's payment link. Full
 * admins (Super Admin or Admin) only, like every other student-record write. */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const staff = await sirahFullStudentStaff(request);
    const body = await request.json().catch(() => null);
    if (typeof body?.orderId !== "string" || !body.orderId || body.orderId.length > 64) throw new SirahError("Invalid registration.");
    return privateJson(await recordPaymentLinkSent(body.orderId, staff));
  } catch (error) { return sirahResponseError(error); }
}
