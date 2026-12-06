import { NextResponse } from "next/server";
import {
  checkSirahOrigin,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction } from "@/lib/audit/admin-log";
import {
  setSirahGroupAdded,
  sirahGroupStatusSchema,
} from "@/services/sirah-group.service";
import { SirahError } from "@/services/sirah-registration.service";

/**
 * The only write open to a Community Lead (SIRAH_VIEWER): mark a student as
 * added to (or removed from) the course group. Strict body, single purpose;
 * every other Sīrah mutation keeps its own unchanged gate.
 */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.canMarkGroupAdded)
      throw new SirahError("You are not authorised to update group status.", 401);
    const parsed = sirahGroupStatusSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        { error: "Choose a registration and whether the student was added." },
        { status: 400 },
      );
    const result = await setSirahGroupAdded(parsed.data, access.actor.label);
    await recordAdminAction(access.actor, { action: "GROUP_STATUS_SET", targetType: "sirah_order", targetId: parsed.data.orderId, details: { added: parsed.data.added } });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
