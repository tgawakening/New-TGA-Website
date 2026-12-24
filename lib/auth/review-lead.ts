import "server-only";
import { cache } from "react";
import { prisma } from "@/lib/prisma";
import { REVIEW_LEAD_GRANT } from "./review-lead-config";

/** True when the user holds an active Review Lead grant. The grant counts only
 * on an active Manager account: callers check that first. */
export const hasActiveReviewLeadGrant = cache(async (userId: string) =>
  Boolean(await prisma.roleGrant.findFirst({ where: { userId, role: REVIEW_LEAD_GRANT, revokedAt: null }, select: { id: true } })),
);
