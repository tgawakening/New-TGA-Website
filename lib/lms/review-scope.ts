import "server-only";
import { prisma } from "@/lib/prisma";
import { hasActiveAdminGrant, type StaffActor } from "@/lib/auth/admin-actor";
import { hasActiveReviewLeadGrant } from "@/lib/auth/review-lead";
import { NO_REVIEWS, type ReviewScope } from "./review-rules";

/**
 * Whose work a staff member may review and score. The one place this is
 * decided, for Student progress and the classwork review workspace alike:
 *   Super Admin                     everyone
 *   Admin, Review Lead              everyone but their own account
 *   Community Lead                  everyone but their own account (as before)
 *   Manager                         only students assigned to them, never themselves
 */
export async function reviewScope(actor: Pick<StaffActor, "role" | "userId" | "email">): Promise<ReviewScope> {
  if (actor.role === "SUPER_ADMIN") return { students: null, self: null };
  if (!actor.userId) return NO_REVIEWS;
  const self = { id: actor.userId, email: actor.email };
  if (actor.role !== "MANAGER") return { students: null, self };
  const rows = await prisma.reviewerAssignment.findMany({ where: { managerUserId: actor.userId }, select: { studentUserId: true } });
  return { students: rows.map((row) => row.studentUserId), self };
}

/** As reviewScope, from taskAdminRole() and the signed-in account. Without a
 * delegated Admin grant, the SUPER_ADMIN tier is the env Super Admin. */
export async function staffReviewScope(role: "SUPER_ADMIN" | "MANAGER", identity: { id: string; email: string } | null): Promise<ReviewScope> {
  const account = { userId: identity?.id ?? null, email: identity?.email ?? null };
  if (role === "SUPER_ADMIN") return reviewScope({ ...account, role: identity && (await hasActiveAdminGrant(identity.id)) ? "ADMIN" : "SUPER_ADMIN" });
  return reviewScope({ ...account, role: identity && (await hasActiveReviewLeadGrant(identity.id)) ? "REVIEW_LEAD" : "MANAGER" });
}
