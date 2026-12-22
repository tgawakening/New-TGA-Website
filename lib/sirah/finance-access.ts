import "server-only";
import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess, STAFF_ACTOR_LABELS } from "@/lib/auth/sirah-workspace";

/** Page-level gate for the Finance page, checked before any money is read:
 * the Super Admin or a delegated Admin (both the SUPER_ADMIN tier). A Manager
 * or Community Lead is sent to the Overview, even on the URL directly.
 * Returns who is viewing, for the page header. */
export async function requireFinanceAccess() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role !== "SUPER_ADMIN") redirect("/admin/sirah/overview");
  return { role: access.role, roleLabel: STAFF_ACTOR_LABELS[access.actor.role], actor: access.actor };
}
