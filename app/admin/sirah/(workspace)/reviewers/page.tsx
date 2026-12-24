import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { ReviewersOverview } from "@/components/sirah/reviewers/reviewers-overview";
import { managersOverview } from "@/services/reviewer-assignment.service";

export const dynamic = "force-dynamic";

/** Managers overview and reviewer assignment: Super Admin, Admin and Review
 * Lead. The service refuses anyone else as well. */
export default async function ReviewersPage() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (!access.canAssignReviewers) redirect("/admin/sirah/overview");
  return <ReviewersOverview {...await managersOverview(access.actor)} />;
}
