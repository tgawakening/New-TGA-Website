import { sirahReadAccess, sirahResponseError } from "@/lib/sirah/http";
import { sirahFeeMonthCsv } from "@/services/sirah-fee-month.service";
import { SirahError } from "@/services/sirah-registration.service";

/** CSV of the Overview's fee-month revenue card: TGA's own (direct) students
 * in the current billing month's paid and pending sets. Read-only. Super
 * Admin only. */
export async function GET(request: Request) {
  try {
    const access = await sirahReadAccess(request);
    if (access.role !== "SUPER_ADMIN")
      throw new SirahError("Payment totals are for the super admin only.", 403);
    const { csv, filename } = await sirahFeeMonthCsv();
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
