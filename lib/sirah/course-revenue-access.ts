import "server-only";
import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess, STAFF_ACTOR_LABELS } from "@/lib/auth/sirah-workspace";

/** Page-level gate, evaluated before reading any revenue data. Full admins
 * (Super Admin or Admin). Returns the acting role's label for the page. */
export async function requireCourseRevenueAccess() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role !== "SUPER_ADMIN") redirect("/admin/sirah/overview");
  return { roleLabel: STAFF_ACTOR_LABELS[access.actor.role] };
}
