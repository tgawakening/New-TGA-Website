import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { MyReviews } from "@/components/sirah/reviewers/my-reviews";
import { reviewQueueFor } from "@/services/reviewer-assignment.service";

export const dynamic = "force-dynamic";

/** A Manager's or Community Lead's own review queue: only the students assigned
 * to the signed-in account, never the roster. Those who assign students are
 * not assigned any, so they go to the Reviewers page. */
export default async function MyReviewsPage() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.canAssignReviewers || !access.actor.userId) redirect("/admin/sirah/reviewers");
  const queue = await reviewQueueFor(access.actor.userId);
  return <MyReviews queue={queue} />;
}
