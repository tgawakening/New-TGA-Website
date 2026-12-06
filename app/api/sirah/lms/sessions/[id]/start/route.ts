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
 * The session's assigned host (a signed-in account whose email is the
 * session ZoomHost's), or any staff member maySupportLiveClass allows (the
 * env Super Admin, Managers, and teachers who are active ZoomHosts) ->
 * re-apply the LMS meeting settings, fetch a fresh start_url from the
 * session's own ZoomHost meeting and 302 to it. Whoever clicks Start starts
 * the class as that configured host (The Global Awakening); nobody uses their
 * own Zoom seat. The start_url is fetched on every call and never stored.
 *
 * There is one host seat, and opening the start_url moves it to this device.
 * So once the class has started (LIVE here, or "started" on Zoom if the
 * webhook has not arrived yet), staff are sent to "Join as co-host" by
 * default. The explicit "I am the host" confirm link (?confirm=1) stays as
 * the deliberate override for taking the host seat back.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const confirmed = new URL(request.url).searchParams.get("confirm") === "1";

  const identity = await getSessionIdentity(request);
  const isAdmin = requireAdminAccess(request) === null;
  if (!identity && !isAdmin) return lmsNotice(401, "Please sign in", "Sign in as class staff to start this class.", { href: "/login", label: "Sign in" });

  const session = await prisma.lmsSession.findUnique({
    where: { id },
    select: { id: true, title: true, status: true, zoomMeetingId: true, zoomHostId: true, zoomHost: { select: { email: true, active: true } } },
  });
  if (!session) return lmsNotice(404, "Class not found", "This class link is not valid.");
  const assignedHost = isAssignedHost(identity, session.zoomHost);
  const staff = !assignedHost && (await maySupportLiveClass(request, identity));
  if (!assignedHost && !staff) return lmsNotice(403, "Not allowed", "Only the class host or Sīrah staff can start this class.");

  const confirmPath = `/api/sirah/lms/sessions/${encodeURIComponent(session.id)}/start?confirm=1`;
  // Staff arriving after the start: join beside the host instead of taking the seat.
  const alreadyStarted = () =>
    lmsNotice(
      409,
      "This class has already started",
      `"${session.title}" is already running as host. Join as co-host so the host stays where they are: you join with your own name, and the host can make you co-host. Opening the host link instead moves the host to this device and disconnects the host's other device.`,
      [
        { href: cohostPath(session.id), label: "Join as co-host" },
        { href: confirmPath, label: "I am the host: open the host link here (moves the host to this device)" },
      ],
    );

  if (session.status === "CANCELLED") return lmsNotice(410, "Class cancelled", `"${session.title}" has been cancelled.`);
  if (session.status === "ENDED") return lmsNotice(409, "Class has ended", `"${session.title}" has ended.`);
  if (!session.zoomMeetingId) return lmsNotice(503, "Not ready", "This class has no Zoom meeting yet.");
  if (session.status === "LIVE" && !confirmed) {
    if (staff) return alreadyStarted();
    return lmsNotice(
      409,
      "This class is already live",
      `"${session.title}" has already been started as host. Opening the host link again moves the host to this device and disconnects the host's other device. Continue only if you are the host and need to rejoin.`,
      { href: confirmPath, label: "I am the host: open the host link here" },
    );
  }

  // Waiting room off, muted on entry, alternative hosts: re-applied before
  // every start so meetings scheduled earlier follow the current settings.
  if (session.status !== "LIVE") await applyLmsMeetingSettings(session);

  let meeting: Awaited<ReturnType<typeof getMeeting>>;
  try {
    meeting = await getMeeting(session.zoomMeetingId);
  } catch (error) {
    console.error("[lms-start] getMeeting failed for session", session.id, error instanceof ZoomApiError ? error.message : error instanceof Error ? error.name : "error");
    return lmsNotice(502, "Zoom unavailable", "Zoom did not return a start link. Please try again shortly.");
  }
  // Zoom already has it running but our webhook has not landed yet.
  if (staff && !confirmed && meeting.status === "started") return alreadyStarted();
  const startUrl = meeting.start_url;
  if (!startUrl || !isZoomUrl(startUrl)) return lmsNotice(502, "Zoom unavailable", "Zoom did not return a start link. Please try again shortly.");
  return lmsRedirect(startUrl);
}
