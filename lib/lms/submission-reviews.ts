import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { StaffActor } from "@/lib/auth/admin-actor";
import { getSirahWorkspaceAccess, STAFF_ACTOR_LABELS } from "@/lib/auth/sirah-workspace";
import { taskAdminRole } from "@/lib/lms/task-admin-access";

/**
 * Staff "Reviewed" marks on task submissions (Student progress). Any Sīrah
 * workspace role may mark: Super Admin, Admin, Manager and Community Lead.
 * Teachers see the marks on their own progress view but cannot add one.
 */

export const REVIEW_COMMENT_MAX = 1000;

export type SubmissionReview = {
  id: string;
  reviewerName: string;
  reviewerRole: string;
  comment: string | null;
  qualityScore: number | null;
  scoreNote: string | null;
  reviewedAt: Date;
};

/** May open the admin Student progress page (and its submission files):
 * the roles taskAdminRole allows, plus Community Leads. */
export async function progressStaffAllowed() {
  if (await taskAdminRole()) return true;
  return (await getSirahWorkspaceAccess())?.role === "COMMUNITY_LEAD";
}

/** The staff member who may mark a submission reviewed, or null. A Super
 * Admin cookie left in a browser where someone else is signed in is refused,
 * as taskAdminRole does for reading submissions. */
export async function progressReviewer(request?: Request): Promise<StaffActor | null> {
  const access = await getSirahWorkspaceAccess(request);
  if (!access) return null;
  if (access.role === "COMMUNITY_LEAD") return access.actor;
  return (await taskAdminRole()) === access.role ? access.actor : null;
}

/** The table arrives with migration 202612170001_lms_submission_staff_review;
 * until it is applied the progress page still renders, with no marks. */
function missingTable(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022");
}

/** Marks per submission id, oldest first (a running list). */
export async function reviewsForSubmissions(submissionIds: string[]) {
  const map = new Map<string, SubmissionReview[]>();
  if (!submissionIds.length) return map;
  try {
    const rows = await prisma.lmsSubmissionStaffReview.findMany({
      where: { submissionId: { in: submissionIds } },
      orderBy: { reviewedAt: "asc" },
      select: { id: true, submissionId: true, reviewerName: true, reviewerRole: true, comment: true, qualityScore: true, scoreNote: true, reviewedAt: true },
    });
    for (const { submissionId, ...row } of rows) map.set(submissionId, [...(map.get(submissionId) ?? []), row]);
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
  return map;
}

async function reviewerName(actor: StaffActor) {
  const user = actor.userId
    ? await prisma.user.findUnique({ where: { id: actor.userId }, select: { fullName: true } })
    : null;
  return (user?.fullName?.trim() || actor.email || STAFF_ACTOR_LABELS[actor.role]).slice(0, 190);
}

/** Adds a "Reviewed" mark, with a score when one was given. */
export async function addSubmissionReview(
  actor: StaffActor,
  submissionId: string,
  input: { comment: string | null; qualityScore: number | null; scoreNote: string | null },
) {
  const submission = await prisma.lmsTaskSubmission.findUnique({ where: { id: submissionId }, select: { id: true } });
  if (!submission) return null;
  return prisma.lmsSubmissionStaffReview.create({
    data: {
      submissionId,
      reviewerId: actor.id.slice(0, 191),
      reviewerName: await reviewerName(actor),
      reviewerRole: actor.role,
      comment: input.comment || null,
      qualityScore: input.qualityScore,
      scoreNote: input.scoreNote || null,
    },
    select: { id: true, reviewerName: true, reviewerRole: true, comment: true, qualityScore: true, scoreNote: true, reviewedAt: true },
  });
}
