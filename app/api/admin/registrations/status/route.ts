import { NextResponse } from "next/server";
import { requireFullAdmin } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { adminRegistrationActionSchema } from "@/lib/validations/admin";
import { adminUpdateRegistrationRecord } from "@/services/admin.service";

export async function POST(request: Request) {
  const actor = await requireFullAdmin(request);
  if (actor instanceof Response) return actor;

  try {
    const json = await request.json();
    const parsed = adminRegistrationActionSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid status update payload." }, { status: 400 });
    }

    const result = await adminUpdateRegistrationRecord(parsed.data);
    await recordAdminAction(actor, { action: `REGISTRATION_${parsed.data.action}`, targetType: "registration", targetId: parsed.data.registrationId, details: parsed.data.note ? { note: parsed.data.note } : undefined });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not update registration." },
      { status: 500 },
    );
  }
}
