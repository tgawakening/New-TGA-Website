import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { SirahAdminStudents } from "@/components/sirah/admin-students";
import { getAdminNotifications } from "@/services/admin.service";
import { SirahPaymentsReceived } from "@/components/sirah/admin-payment-totals";

/** Payments and reviews: the Students list pre-filtered to registrations that
 * need staff attention. Same component, same actions, same endpoint gates. */
export default async function SirahPaymentsPage() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role === "COMMUNITY_LEAD") redirect("/admin/sirah/overview");
  const notifications = access.readOnly ? [] : await getAdminNotifications();
  return (
    <>
    <SirahAdminStudents
      view="payments"
      initialPayment="NEEDS_ATTENTION"
      initialNotifications={notifications}
      readOnly={access.readOnly}
      canManageEnrolments={access.canManageEnrolments}
      canMarkGroupAdded={access.canMarkGroupAdded}
      canManageRecords={access.role === "SUPER_ADMIN"}
      canExcludeRecords={access.role === "SUPER_ADMIN" || access.role === "MANAGER"}
      fullDetail={access.fullStudentAccess}
      canSendPaymentLink={access.canSendPaymentLink}
    />
    {/* All-time breakdown (moved from the Overview); the API is Super Admin only. */}
    {access.role === "SUPER_ADMIN" && <SirahPaymentsReceived />}
    </>
  );
}
