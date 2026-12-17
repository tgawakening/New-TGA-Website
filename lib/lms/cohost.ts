import "server-only";
import { requireAdminAccess } from "@/lib/auth/admin";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { hostsForIdentity } from "./schedule";

/**
 * Who may join a live class as staff ("Join as co-host"), with their OWN
 * identity, never the host's: the env Super Admin, workspace Managers, and
 * teachers (accounts whose email is an active ZoomHost's). They get the
 * meeting's ordinary join link, not the host start link, so they can never
 * take over the Global Awakening host seat. Whether they then become co-host
 * is decided by Zoom: an alternative host (lmsAlternativeHosts) joining while
 * the host is in the meeting is made co-host automatically; anyone else joins
 * as a participant for the host to promote.
 */
export async function maySupportLiveClass(request: Request, identity: { id: string; email: string } | null) {
  if (requireAdminAccess(request) === null) return true;
  const access = await getSirahWorkspaceAccess(request);
  if (access?.role === "SUPER_ADMIN" || access?.role === "MANAGER") return true;
  return (await hostsForIdentity(identity)).length > 0;
}

export const cohostPath = (id: string) => `/api/sirah/lms/sessions/${encodeURIComponent(id)}/cohost`;

/** The explicit force re-host: without confirm it shows the warning page; with
 * confirm it opens the host start_url and moves the host seat to this device. */
export const rehostPath = (id: string, confirm = false) =>
  `/api/sirah/lms/sessions/${encodeURIComponent(id)}/start?rehost=1${confirm ? "&confirm=1" : ""}`;
