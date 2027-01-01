import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { SirahAdminCohort } from "@/components/sirah/admin-cohort";
import { SirahAdminManualPayment } from "@/components/sirah/admin-manual-payment";
import { SirahAdminPaymentLinkMessage } from "@/components/sirah/admin-payment-link-message";

/** Course settings: the manual payment account and notice, the WhatsApp
 * payment link message, and the paid
 * teaching commencement editor. Cosmetic gate only; each API keeps its own
 * checks. */
export default async function SirahSettingsPage() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.readOnly) redirect("/admin/sirah/overview");
  return (
    <>
      <section className="ga-admin-workspace-card" aria-label="Manual payment account">
        <SirahAdminManualPayment />
      </section>
      <section className="ga-admin-workspace-card" aria-label="WhatsApp payment link message">
        <SirahAdminPaymentLinkMessage />
      </section>
      <section className="ga-admin-workspace-card" aria-label="Paid teaching commencement">
        <SirahAdminCohort />
      </section>
    </>
  );
}
