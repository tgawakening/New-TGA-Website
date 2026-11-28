import { requireAdminAccess } from "@/lib/auth/admin";
import { getSessionIdentity } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { isAssignedHost, isZoomUrl } from "@/lib/lms/access";
import { cohostPath, maySupportLiveClass } from "@/lib/lms/cohost";
import { lmsNotice, lmsRedirect } from "@/lib/lms/http";
import { applyLmsMeetingSettings } from "@/lib/lms/sessions";
import { getMeeting, ZoomApiError } from "@/lib/zoom/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sirah/lms/sessions/[id]/start
 * ONLY the session's assigned host (a signed-in account whose email is the
 * session ZoomHost's) -> re-apply the LMS meeting settings, fetch a fresh
 * start_url from Zoom and 302 to it. The start_url signs in as the host Zoom
 * user (The Global Awakening), so it is never handed to anyone else: admins,
 * managers and other teachers are sent to "Join as co-host" instead, which
 * joins with their own identity. Once the class is live the host is asked to
 * confirm before the host link opens again (it moves the host seat to this
 * device). The start_url is fetched on every call and never stored.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const confirmed = new URL(request.url).searchParams.get("confirm") === "1";

  const identity = await getSessionIdentity(request);
  const isAdmin = requireAdminAccess(request) === null;
  if (!identity && !isAdmin) return lmsNotice(401, "Please sign in", "Sign in as the class host to start this class.", { href: "/login", label: "Sign in" });

  const session = await prisma.lmsSession.findUnique({
    where: { id },
    select: { id: true, title: true, status: true, zoomMeetingId: true, zoomHostId: true, zoomHost: { select: { email: true, active: true } } },
  });
  if (!session) return lmsNotice(404, "Class not found", "This class link is not valid.");
  if (!isAssignedHost(identity, session.zoomHost)) {
    if (await maySupportLiveClass(request, identity))
      return lmsNotice(
        403,
        "Only the class host can start this class",
        `"${session.title}" is started by its assigned host only, so there is only ever one Global Awakening host. Join as co-host instead: you join with your own name, and the host can make you co-host.`,
        { href: cohostPath(session.id), label: "Join as co-host" },
      );
    return lmsNotice(403, "Not the host", "Only the assigned host can start this class.");
  }

  if (session.status === "CANCELLED") return lmsNotice(410, "Class cancelled", `"${session.title}" has been cancelled.`);
  if (session.status === "ENDED") return lmsNotice(409, "Class has ended", `"${session.title}" has ended.`);
  if (!session.zoomMeetingId) return lmsNotice(503, "Not ready", "This class has no Zoom meeting yet.");
  if (session.status === "LIVE" && !confirmed)
    return lmsNotice(
      409,
      "This class is already live",
      `"${session.title}" has already been started as host. Opening the host link again moves the host to this device and disconnects the host's other device. Continue only if you are the host and need to rejoin.`,
      { href: `/api/sirah/lms/sessions/${encodeURIComponent(session.id)}/start?confirm=1`, label: "I am the host: open the host link here" },
    );

  // Waiting room off, muted on entry, alternative hosts: re-applied before
  // every start so meetings scheduled earlier follow the current settings.
  if (session.status !== "LIVE") await applyLmsMeetingSettings(session);

  let startUrl: string;
  try {
    startUrl = (await getMeeting(session.zoomMeetingId)).start_url;
  } catch (error) {
    console.error("[lms-start] getMeeting failed for session", session.id, error instanceof ZoomApiError ? error.message : error instanceof Error ? error.name : "error");
    return lmsNotice(502, "Zoom unavailable", "Zoom did not return a start link. Please try again shortly.");
  }
  if (!startUrl || !isZoomUrl(startUrl)) return lmsNotice(502, "Zoom unavailable", "Zoom did not return a start link. Please try again shortly.");
  return lmsRedirect(startUrl);
}
