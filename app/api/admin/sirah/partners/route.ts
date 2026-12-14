import { sirahReadAccess, sirahResponseError } from "@/lib/sirah/http";
import { sirahPartnerCodes, sirahPartnerCsv } from "@/services/sirah-partners.service";
import { SirahError } from "@/services/sirah-registration.service";

/** CSV of one referral partner's students and their status and amount for the
 * current billing month, to share with the partner. Read-only. Super Admin
 * and Managers, like the Partners page. */
export async function GET(request: Request) {
  try {
    const access = await sirahReadAccess(request);
    if (access.role !== "SUPER_ADMIN" && access.role !== "MANAGER")
      throw new SirahError("Partner reports are for the super admin and managers only.", 403);
    const code = new URL(request.url).searchParams.get("partner") || "";
    if (!(await sirahPartnerCodes()).includes(code))
      throw new SirahError("Choose a valid referral partner.", 400);
    const { csv, filename } = await sirahPartnerCsv(code);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv;charset=utf-8",
        "Content-Disposition": `attachment; filename=${filename}`,
        "Cache-Control": "private,no-store",
      },
    });
  } catch (error) {
    return sirahResponseError(error);
  }
}
