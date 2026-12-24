import { NextResponse } from "next/server";
import { z } from "zod";
import { REVIEW_LEAD_LABEL } from "@/lib/auth/review-lead-config";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { checkSirahOrigin, privateJson, sirahResponseError } from "@/lib/sirah/http";
import { assignNumber, assignStudents, distributeUnassigned, ReviewerAssignmentError } from "@/services/reviewer-assignment.service";
import { SirahError } from "@/services/sirah-registration.service";

const id = z.string().min(1).max(191);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ASSIGN"), studentIds: z.array(id).min(1).max(500), managerUserId: id }).strict(),
  z.object({ action: z.literal("ASSIGN_NUMBER"), managerUserId: id, count: z.number().int().min(1).max(10_000) }).strict(),
  z.object({ action: z.literal("DISTRIBUTE"), managerUserIds: z.array(id).min(1).max(200) }).strict(),
]);

/** Assign students to the Manager or Community Lead who reviews them: chosen
 * students, a number from the unassigned pool, or all unassigned shared out. Super Admin, Admin or
 * Review Lead; the service checks the actor and the self-review rule again. */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.canAssignReviewers) throw new SirahError(`Only the Super Admin, an Admin or a ${REVIEW_LEAD_LABEL} can assign students.`, 403);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Check the assignment and try again." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
    const input = parsed.data;
    try {
      return privateJson(
        input.action === "ASSIGN"
          ? await assignStudents(access.actor, input.studentIds, input.managerUserId)
          : input.action === "ASSIGN_NUMBER"
            ? await assignNumber(access.actor, input.managerUserId, input.count)
            : await distributeUnassigned(access.actor, input.managerUserIds),
      );
    } catch (error) {
      if (error instanceof ReviewerAssignmentError) throw new SirahError(error.message, error.status);
      throw error;
    }
  } catch (error) {
    return sirahResponseError(error);
  }
}
