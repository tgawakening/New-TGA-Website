import "server-only";
import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess, STAFF_ACTOR_LABELS } from "@/lib/auth/sirah-workspace";

/** Page-level gate for the Finance page, checked before any money is read:
 * the Super Admin, a delegated Admin or a Manager. A Community Lead is sent
 * to the Overview. Returns who is viewing, for the page header. */
export async function requireFinanceAccess() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role !== "SUPER_ADMIN" && access.role !== "MANAGER") redirect("/admin/sirah/overview");
  return { role: access.role, roleLabel: STAFF_ACTOR_LABELS[access.actor.role], actor: access.actor };
}
