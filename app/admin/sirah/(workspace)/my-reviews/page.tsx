import Link from "next/link";
import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { MyReviews } from "@/components/sirah/reviewers/my-reviews";
import { reviewQueueFor } from "@/services/reviewer-assignment.service";

export const dynamic = "force-dynamic";

/** A Manager's (or Review Lead's) own review queue: only the students assigned
 * to the signed-in account, never the roster. */
export default async function MyReviewsPage() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role !== "MANAGER" || !access.actor.userId) redirect("/admin/sirah/overview");
  const queue = await reviewQueueFor(access.actor.userId);
  return <MyReviews queue={queue} assignLink={access.canAssignReviewers ? <Link href="/admin/sirah/reviewers">Assign students</Link> : null} />;
}
