import { requireAdminAccess } from "@/lib/auth/admin";
import { getSessionIdentity } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { isAssignedHost, isZoomUrl } from "@/lib/lms/access";
import { cohostPath, maySupportLiveClass, rehostPath } from "@/lib/lms/cohost";
import { lmsNotice, lmsRedirect } from "@/lib/lms/http";
import { applyLmsMeetingSettings } from "@/lib/lms/sessions";
import { getMeeting, ZoomApiError } from "@/lib/zoom/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sirah/lms/sessions/[id]/start
 * Before the class is live: the session's assigned host or any staff member
 * maySupportLiveClass allows (env Super Admin, Managers, teachers) -> re-apply
 * the LMS meeting settings, fetch a fresh start_url from the session's own
 * ZoomHost meeting and 302 to it. Whoever starts first starts the class as
 * that one licensed host account. The start_url is never stored.
 *
 * There is one host seat, and opening the start_url again moves it to the
 * new device and disconnects the old one. So once the class is live (LIVE
 * here, or "started" on Zoom before the webhook lands), EVERYONE, the
 * assigned host included, is redirected to the co-host join: they join with
 * their own identity and the current host is never touched.
 *
 * The only way to the host seat of a live class is the explicit force
 * re-host link (?rehost=1), which first shows a warning page; the warning's
 * button (?rehost=1&confirm=1) is what actually opens the start_url. It is
 * the recovery path for a host whose device dropped.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const rehost = query.get("rehost") === "1";
  const rehostConfirmed = rehost && query.get("confirm") === "1";

  const identity = await getSessionIdentity(request);
  const isAdmin = requireAdminAccess(request) === null;
  if (!identity && !isAdmin) return lmsNotice(401, "Please sign in", "Sign in as class staff to start this class.", { href: "/login", label: "Sign in" });

  const session = await prisma.lmsSession.findUnique({
    where: { id },
    select: { id: true, title: true, status: true, zoomMeetingId: true, zoomHostId: true, zoomHost: { select: { email: true, active: true, userId: true } } },
  });
  if (!session) return lmsNotice(404, "Class not found", "This class link is not valid.");
  const allowed = isAssignedHost(identity, session.zoomHost) || (await maySupportLiveClass(request, identity));
  if (!allowed) return lmsNotice(403, "Not allowed", "Only the class host or Sīrah staff can start this class.");

  if (session.status === "CANCELLED") return lmsNotice(410, "Class cancelled", `"${session.title}" has been cancelled.`);
  if (session.status === "ENDED") return lmsNotice(409, "Class has ended", `"${session.title}" has ended.`);
  if (!session.zoomMeetingId) return lmsNotice(503, "Not ready", "This class has no Zoom meeting yet.");

  const live = session.status === "LIVE";
  // A live class: join beside the host, never take the seat, unless this is
  // the deliberate force re-host.
  if (live && !rehost) return lmsRedirect(cohostPath(session.id));
  if (live && !rehostConfirmed) return rehostWarning(session);

  // Waiting room off, muted on entry, alternative hosts: re-applied before
  // every start so meetings scheduled earlier follow the current settings.
  if (!live) await applyLmsMeetingSettings(session);

  let meeting: Awaited<ReturnType<typeof getMeeting>>;
  try {
    meeting = await getMeeting(session.zoomMeetingId);
  } catch (error) {
    console.error("[lms-start] getMeeting failed for session", session.id, error instanceof ZoomApiError ? error.message : error instanceof Error ? error.name : "error");
    return lmsNotice(502, "Zoom unavailable", "Zoom did not return a start link. Please try again shortly.");
  }
  // Zoom already has it running but our webhook has not landed yet: same rule as LIVE.
  if (meeting.status === "started" && !rehostConfirmed) return rehost ? rehostWarning(session) : lmsRedirect(cohostPath(session.id));
  const startUrl = meeting.start_url;
  if (!startUrl || !isZoomUrl(startUrl)) return lmsNotice(502, "Zoom unavailable", "Zoom did not return a start link. Please try again shortly.");
  return lmsRedirect(startUrl);
}

function rehostWarning(session: { id: string; title: string }) {
  return lmsNotice(
    409,
    "Force re-host: this disconnects the current host",
    `"${session.title}" is already running. Continuing moves the host seat to this device and DISCONNECTS whoever is hosting now (their device leaves the host seat). Only do this if the host's device has dropped and the class has no host. To help with a running class, join as co-host instead.`,
    [
      { href: cohostPath(session.id), label: "Join as co-host (recommended)" },
      { href: rehostPath(session.id, true), label: "Move the host seat to this device and disconnect the current host" },
    ],
  );
}
