import { NextResponse } from "next/server";
import { z } from "zod";
import { checkSirahOrigin, privateJson, sirahResponseError } from "@/lib/sirah/http";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { addSubmissionReview, progressReviewer, REVIEW_COMMENT_MAX } from "@/lib/lms/submission-reviews";
import { SirahError } from "@/services/sirah-registration.service";

const schema = z
  .object({
    submissionId: z.string().min(1).max(191),
    comment: z.string().trim().max(REVIEW_COMMENT_MAX).optional(),
  })
  .strict();

/** Mark a student's task submission "Reviewed", with an optional short
 * comment. Super Admin, Admin, Manager or Community Lead. Append-only: each
 * mark adds a row, so the submission keeps a running list. */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const actor = await progressReviewer(request);
    if (!actor) throw new SirahError("Sīrah workspace access is required to review submissions.", 403);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return NextResponse.json(
        { error: `Keep the comment under ${REVIEW_COMMENT_MAX} characters.` },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    const review = await addSubmissionReview(actor, parsed.data.submissionId, parsed.data.comment || null);
    if (!review) throw new SirahError("Submission not found.", 404);
    await recordAdminAction(actor, {
      action: "TASK_SUBMISSION_REVIEWED",
      targetType: "lms_task_submission",
      targetId: parsed.data.submissionId,
      details: review.comment ? { comment: review.comment } : undefined,
    });
    return privateJson({ review });
  } catch (error) {
    return sirahResponseError(error);
  }
}
