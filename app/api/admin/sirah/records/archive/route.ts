import { NextResponse } from "next/server";
import {
  checkSirahOrigin,
  sirahFullAdmin,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { sirahBulkArchiveSchema } from "@/lib/sirah/admin-records";
import { applySirahBulkArchive } from "@/services/sirah-records.service";
import { SirahError } from "@/services/sirah-registration.service";

// Checkbox selection: archive many records (kept, never purged, restorable).
// Full admins only (env Super Admin or delegated Admin). The schema carries only record ids and the service only sets the
// kept archive, so this endpoint can never delete anything; every record it
// archives is skipped by the maintenance purge and can be restored.
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const actor = await sirahFullAdmin(request).catch(() => {
      throw new SirahError("Only the super admin or an admin can archive records.", 403);
    });
    const parsed = sirahBulkArchiveSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        {
          error: "Choose at least one record to archive.",
          fields: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    const result = await applySirahBulkArchive(parsed.data, actor.label);
    await recordAdminAction(actor, { action: "RECORDS_BULK_ARCHIVED", targetType: "sirah_order", targetId: parsed.data.orderIds.length === 1 ? parsed.data.orderIds[0] : `${parsed.data.orderIds.length} records`, details: { orderIds: parsed.data.orderIds } });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
