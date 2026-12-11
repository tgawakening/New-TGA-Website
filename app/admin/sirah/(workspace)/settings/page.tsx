import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { SirahAdminCohort } from "@/components/sirah/admin-cohort";

/** Course settings: the paid teaching commencement editor (moved from the
 * Overview). Cosmetic gate only; the cohort API keeps its own checks. */
export default async function SirahSettingsPage() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.readOnly) redirect("/admin/sirah/overview");
  return (
    <section className="ga-admin-workspace-card" aria-label="Paid teaching commencement">
      <SirahAdminCohort />
    </section>
  );
}
