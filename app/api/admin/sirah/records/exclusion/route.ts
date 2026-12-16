import { NextResponse } from "next/server";
import {
  checkSirahOrigin,
  sirahFullStudentStaff,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { sirahBulkExclusionSchema } from "@/lib/sirah/admin-records";
import { applySirahBulkExclusion } from "@/services/sirah-records.service";

// Checkbox selection: exclude / un-exclude many records from analytics.
// Super Admin or Admin (the selection is hidden from Managers and Community
// Leads). The schema only knows EXCLUDE and INCLUDE, and the
// service only toggles the analytics flag, so this endpoint can never archive,
// restore or delete anything. Delete stays one record at a time on /records.
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const staff = await sirahFullStudentStaff(request);
    const parsed = sirahBulkExclusionSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        {
          error: "Choose exclude or un-exclude and at least one record.",
          fields: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    const result = await applySirahBulkExclusion(parsed.data, staff.label);
    await recordAdminAction(staff, { action: `RECORDS_BULK_${parsed.data.action}`, targetType: "sirah_order", targetId: parsed.data.orderIds.length === 1 ? parsed.data.orderIds[0] : `${parsed.data.orderIds.length} records`, details: { orderIds: parsed.data.orderIds } });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
