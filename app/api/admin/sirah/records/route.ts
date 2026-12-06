import { NextResponse } from "next/server";
import {
  checkSirahOrigin,
  sirahExclusionStaff,
  sirahFullAdmin,
  sirahSuperAdmin,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import type { StaffActor } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { sirahRecordsActionSchema } from "@/lib/sirah/admin-records";
import { applySirahRecordsAction } from "@/services/sirah-records.service";
import { SirahError } from "@/services/sirah-registration.service";

// ONE record per request. Exclude / include (mark as test): full admins or
// managers. Archive (kept) and restore: full admins (Super Admin or Admin).
// Delete (archive then permanent purge): env Super Admin only. Community leads, viewers and everyone else cannot reach this,
// whatever the UI shows. Nothing here hard-deletes a row.
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await getSirahWorkspaceAccess(request);
    if (access?.role !== "SUPER_ADMIN" && access?.role !== "MANAGER")
      throw new SirahError("Only the super admin or a manager can manage test records.", 403);
    const parsed = sirahRecordsActionSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        {
          error: "Choose an action and one record.",
          fields: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    const { action } = parsed.data;
    let staff: StaffActor;
    if (action === "ARCHIVE") {
      // "Delete": the maintenance purge removes the record for good later.
      staff = await sirahSuperAdmin(request).catch(() => {
        throw new SirahError("Only the Super Admin can delete records.", 403);
      });
    } else if (action === "ARCHIVE_KEEP" || action === "RESTORE") {
      staff = await sirahFullAdmin(request).catch(() => {
        throw new SirahError("Only the super admin or an admin can archive or restore records.", 403);
      });
    } else {
      staff = await sirahExclusionStaff(request);
    }
    const result = await applySirahRecordsAction(parsed.data, staff.label);
    await recordAdminAction(staff, { action: `RECORD_${action}`, targetType: "sirah_order", targetId: parsed.data.orderId, details: parsed.data.note ? { note: parsed.data.note } : undefined });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
