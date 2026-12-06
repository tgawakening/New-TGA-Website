import { NextResponse } from "next/server";
import {
  checkSirahOrigin,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { sirahAdminCustomLinkSchema } from "@/lib/sirah/admin-custom";
import { createSirahAdminCustomLink } from "@/services/sirah-admin-custom-link.service";
import { SirahError } from "@/services/sirah-registration.service";

// Same gate as enrolment actions: a full admin (Super Admin or Admin) or a DB SIRAH_REVIEWER.
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.canManageEnrolments)
      throw new SirahError("You are not authorised to manage enrolments.", 401);
    const parsed = sirahAdminCustomLinkSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        {
          error: "Check the student details, country and custom amount.",
          fields: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    const result = await createSirahAdminCustomLink(parsed.data, access.actor.label);
    await recordAdminAction(access.actor, { action: "CUSTOM_LINK_CREATED", targetType: "student_email", targetId: parsed.data.email, details: { plan: parsed.data.plan } });
    return privateJson(result);
  } catch (error) {
    return sirahResponseError(error);
  }
}
