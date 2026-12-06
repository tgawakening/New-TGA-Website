import "server-only";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction, type AdminActionEntry } from "./admin-log";

/** Log an action by the signed-in staff member (Super Admin, Admin, Manager
 * or Community Lead) after it succeeded. Does nothing for anyone else, so
 * teachers' and students' own actions are not admin activity. */
export async function recordCurrentStaffAction(entry: AdminActionEntry, when = true) {
  if (!when) return;
  const access = await getSirahWorkspaceAccess();
  if (access) await recordAdminAction(access.actor, entry);
}
