import { NextResponse } from "next/server";
import {
  checkSirahOrigin,
  sirahReadAccess,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import {
  listSirahAdmin,
  listSirahAdminForCsv,
  actOnSirahOrder,
  sirahCsv,
} from "@/services/sirah-admin.service";
import { sirahAdminActionSchema } from "@/lib/sirah/validation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { SirahError } from "@/services/sirah-registration.service";

// Enrolment actions (View Details) are for full admins (Super Admin or Admin);
// Managers and Community Leads are refused. Refunds (and the annual-refund
// quote that precedes them) stay env super-admin only.
const REFUND_ACTIONS = new Set(["REFUND", "QUOTE_ANNUAL_REFUND"]);
export async function GET(request: Request) {
  try {
    const access = await sirahReadAccess(request);
    if (access.role === "COMMUNITY_LEAD") throw new SirahError("Student records are not available for this role.", 403);
    const params = new URL(request.url).searchParams;
    // The excluded (test / junk) view is for the super admin and managers,
    // who can exclude / un-exclude. The archive (soft-deleted records
    // awaiting purge) stays super-admin only.
    if (access.role !== "SUPER_ADMIN" && access.role !== "MANAGER")
      params.delete("excluded");
    if (access.role !== "SUPER_ADMIN") params.delete("archived");
    // The CSV covers every record matching the filters, not just one page.
    if (params.get("format") === "csv")
      return new Response(sirahCsv(await listSirahAdminForCsv(params)), {
        headers: {
          "Content-Type": "text/csv;charset=utf-8",
          "Content-Disposition": "attachment; filename=sirah-students.csv",
          "Cache-Control": "private,no-store",
        },
      });
    return privateJson(await listSirahAdmin(params));
  } catch (error) {
    return sirahResponseError(error);
  }
}
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    // Full admins only: Managers and Community Leads see just the grace
    // access section of View Details and may not run enrolment actions.
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.canManageEnrolments)
      throw new SirahError("You are not authorised to manage enrolments.", 401);
    if (!access.fullStudentAccess)
      throw new SirahError("Only the Super Admin or an Admin can change enrolments.", 403);
    const parsed = sirahAdminActionSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        {
          error:
            "Check the action, verified amount, currency and required reason.",
          fields: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    // Completing a Stripe / PayPal registration with a manual payment is for
    // the super admin and managers only (stated explicitly, not just implied
    // by canManageEnrolments).
    if (
      ["COMPLETE_MANUALLY", "REDUCE_FEE"].includes(parsed.data.action) &&
      access.role !== "SUPER_ADMIN" &&
      access.role !== "MANAGER"
    )
      throw new SirahError("Only the Super Admin or a Manager can complete a payment manually or reduce a fee.", 403);
    // Clearing a reduced agreed fee: full admins (Super Admin or Admin).
    if (parsed.data.action === "CLEAR_REDUCED_FEE" && access.role !== "SUPER_ADMIN")
      throw new SirahError("Only the Super Admin or an Admin can clear a reduced agreed fee.", 403);
    // Refunds remain restricted to the env Super Admin (the main administrator).
    if (REFUND_ACTIONS.has(parsed.data.action) && !access.superAdmin)
      throw new SirahError("Refunds require the main administrator.", 403);
    // Audit actor: "admin:<email>" for the Super Admin, "delegated-admin:<email>"
    // for an Admin, "reviewer:<email>" for a Manager.
    const result = await actOnSirahOrder(parsed.data, access.actor.label);
    await recordAdminAction(access.actor, { action: `ENROLMENT_${parsed.data.action}`, targetType: "sirah_order", targetId: parsed.data.orderId });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
