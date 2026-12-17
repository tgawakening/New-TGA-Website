import { requireAdminAccess } from "@/lib/auth/admin";
import { getSessionIdentity } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { isAssignedHost, isZoomUrl, namedGuestJoinUrl, staffDisplayName, studentJoinWindow } from "@/lib/lms/access";
import { maySupportLiveClass } from "@/lib/lms/cohost";
import { decryptField, sessionFieldContext } from "@/lib/lms/field-crypto";
import { lmsNotice, lmsRedirect } from "@/lib/lms/http";
import { startPath } from "@/lib/lms/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sirah/lms/sessions/[id]/cohost
 * Staff (env Super Admin, workspace Managers, teachers) and the session's
 * assigned-host account -> 302 to a Zoom web-client guest join link that
 * carries their TGA name (fullName, else the email before "@"), so they show
 * up as themselves and never as a second "The Global Awakening". No Zoom
 * account or email is needed; the host makes them co-host with one click.
 * Zoom only uses that name when the browser is NOT signed in to a Zoom
 * account: a browser signed in to the shared account joins as that account,
 * and nothing here can override it. Only while the class is joinable (live,
 * or inside its window). The join URL travels only in the Location header.
 * Staff joins are not student attendance, so no SessionJoinIntent is written.
 *
 * The start route sends everyone here once a class is live, so a second
 * person or device never opens the start_url and kicks the current host.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getSessionIdentity(request);
  if (!identity && requireAdminAccess(request) !== null)
    return lmsNotice(401, "Please sign in", "Sign in with your staff account to join this class as co-host.", { href: "/login", label: "Sign in" });

  const session = await prisma.lmsSession.findUnique({
    where: { id },
    select: { id: true, title: true, zoomMeetingId: true, startsAt: true, durationMin: true, status: true, joinUrlEncrypted: true, zoomHost: { select: { email: true, active: true, userId: true } } },
  });
  if (!session) return lmsNotice(404, "Class not found", "This class link is not valid.");
  if (!isAssignedHost(identity, session.zoomHost) && !(await maySupportLiveClass(request, identity)))
    return lmsNotice(403, "Staff only", "Only the course team can join a class as co-host.");

  if (session.status === "CANCELLED") return lmsNotice(410, "Class cancelled", `"${session.title}" has been cancelled.`);
  const window = studentJoinWindow(session);
  if (window === "ended") return lmsNotice(409, "Class has ended", `"${session.title}" has ended.`);
  if (window === "not_open")
    return lmsNotice(409, "Not live yet", `"${session.title}" is not live yet. Start it, or join as co-host once someone has started it.`, { href: startPath(session.id), label: "Start the class" });

  if (!session.joinUrlEncrypted) return lmsNotice(503, "Not ready", "This class has no Zoom meeting yet.");
  let joinUrl: string;
  try {
    joinUrl = decryptField(session.joinUrlEncrypted, sessionFieldContext(session.id, "joinUrl"));
  } catch (error) {
    console.error("[lms-cohost] join URL unavailable for session", session.id, error instanceof Error ? error.name : "error");
    return lmsNotice(503, "Not available", "The class link could not be opened.");
  }
  if (!isZoomUrl(joinUrl)) return lmsNotice(503, "Not available", "The class link could not be opened.");
  const guestUrl = namedGuestJoinUrl(joinUrl, staffDisplayName(identity), session.zoomMeetingId);
  if (!guestUrl || !isZoomUrl(guestUrl)) return lmsNotice(503, "Not available", "The class link could not be opened.");
  return lmsRedirect(guestUrl);
}
