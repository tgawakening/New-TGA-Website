import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { SirahAdminStudents } from "@/components/sirah/admin-students";
import { getAdminNotifications } from "@/services/admin.service";
import { sirahStandingFilter } from "@/lib/sirah/left-students";
import { STUDENT_PARTNER_FILTERS } from "@/lib/sirah/partners";

export default async function SirahAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ order?: string; group?: string; payment?: string; enrolment?: string; excluded?: string; archived?: string; partner?: string }>;
}) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role === "COMMUNITY_LEAD") redirect("/admin/sirah/overview");
  const [{ order, group, payment, enrolment, excluded, archived, partner }, notifications] = await Promise.all([
    searchParams,
    access.readOnly ? Promise.resolve([]) : getAdminNotifications(),
  ]);
  // Referral partner: TGA's own (direct) students unless a partner or "all"
  // is asked for. A link to one record looks across every source.
  const initialPartner = STUDENT_PARTNER_FILTERS.some((option) => option.value === partner)
    ? partner
    : order
      ? "all"
      : "direct";
  return (
    <SirahAdminStudents
      key={`${order}|${group}|${payment}|${enrolment}|${excluded}|${archived}|${initialPartner}`}
      initialPartner={initialPartner}
      initialOrder={order}
      initialGroup={group === "NOT_ADDED" || group === "ADDED" ? group : ""}
      initialPayment={payment === "PAID" || payment === "GRACE_ACCESS" || payment === "MONTH_TO_CHASE" || payment === "RECEIPTS_TO_APPROVE" ? payment : ""}
      initialEnrolment={enrolment === "CANCELLED" ? enrolment : sirahStandingFilter(enrolment) ?? ""}
      initialNotifications={notifications}
      readOnly={access.readOnly}
      canManageEnrolments={access.canManageEnrolments}
      canMarkGroupAdded={access.canMarkGroupAdded}
      canManageRecords={access.role === "SUPER_ADMIN"}
      canExcludeRecords={access.role === "SUPER_ADMIN" || access.role === "MANAGER"}
      fullDetail={access.fullStudentAccess}
      canSendPaymentLink={access.canSendPaymentLink}
      initialExcluded={excluded === "only"}
      initialArchived={archived === "only"}
    />
  );
}
