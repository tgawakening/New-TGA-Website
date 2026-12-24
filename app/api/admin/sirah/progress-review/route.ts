import { NextResponse } from "next/server";
import { z } from "zod";
import { checkSirahOrigin, privateJson, sirahResponseError } from "@/lib/sirah/http";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { addSubmissionReview, mayReviewSubmission, progressReviewer, REVIEW_COMMENT_MAX } from "@/lib/lms/submission-reviews";
import { MAX_QUALITY_SCORE, SCORE_NEEDING_NOTE, SCORE_NOTE_MAX } from "@/lib/scoring/config";
import { SirahError } from "@/services/sirah-registration.service";

const schema = z
  .object({
    submissionId: z.string().min(1).max(191),
    comment: z.string().trim().max(REVIEW_COMMENT_MAX, `Keep the comment under ${REVIEW_COMMENT_MAX} characters.`).optional(),
    qualityScore: z.number().int().min(0).max(MAX_QUALITY_SCORE).optional(),
    scoreNote: z.string().trim().max(SCORE_NOTE_MAX, `Keep the reason under ${SCORE_NOTE_MAX} characters.`).optional(),
  })
  .strict()
  .refine((input) => input.qualityScore !== SCORE_NEEDING_NOTE || Boolean(input.scoreNote), {
    message: `Give a one-line reason for a score of ${SCORE_NEEDING_NOTE}.`,
    path: ["scoreNote"],
  });

/** Mark a student's task submission "Reviewed", with an optional 0-3 score
 * and short comment. A Manager only for students
 * assigned to them; nobody but the Super Admin for their own account. Append-only: each
 * mark adds a row, so the submission keeps a running list. */
export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const actor = await progressReviewer(request);
    if (!actor) throw new SirahError("Sīrah workspace access is required to review submissions.", 403);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return NextResponse.json(
        { error: parsed.error.issues.find((issue) => issue.path[0] === "comment" || issue.path[0] === "scoreNote")?.message ?? "Check the review and try again." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    const { submissionId, comment, scoreNote } = parsed.data;
    const qualityScore = parsed.data.qualityScore ?? null;
    const allowed = await mayReviewSubmission(actor, submissionId);
    if (allowed === null) throw new SirahError("Submission not found.", 404);
    if (!allowed) throw new SirahError("You can only review students assigned to you, and never your own work.", 403);
    const review = await addSubmissionReview(actor, submissionId, {
      comment: comment || null,
      qualityScore,
      // Only the top score carries a reason.
      scoreNote: qualityScore === SCORE_NEEDING_NOTE ? scoreNote?.replace(/\s+/g, " ") || null : null,
    });
    if (!review) throw new SirahError("Submission not found.", 404);
    await recordAdminAction(actor, {
      action: "TASK_SUBMISSION_REVIEWED",
      targetType: "lms_task_submission",
      targetId: submissionId,
      details:
        review.comment || qualityScore !== null
          ? {
              ...(review.comment ? { comment: review.comment } : {}),
              ...(qualityScore !== null ? { qualityScore } : {}),
              ...(review.scoreNote ? { scoreNote: review.scoreNote } : {}),
            }
          : undefined,
    });
    return privateJson({ review });
  } catch (error) {
    return sirahResponseError(error);
  }
}
