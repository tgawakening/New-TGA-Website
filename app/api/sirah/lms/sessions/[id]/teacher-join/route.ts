import { getSessionIdentity } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { JOIN_OPENS_MINUTES_BEFORE, isPlainJoinUrl, joinOpensAt, studentJoinWindow } from "@/lib/lms/access";
import { decryptField, sessionFieldContext } from "@/lib/lms/field-crypto";
import { lmsNotice, lmsRedirect, utcLabel } from "@/lib/lms/http";
import { hostsForIdentity } from "@/lib/lms/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sirah/lms/sessions/[id]/teacher-join
 * The teacher portal's Join: a signed-in teacher (hostsForIdentity) -> 302 to
 * the meeting's plain join_url (meeting number + passcode), which opens the
 * Zoom app. They join as a normal participant under whatever Zoom account
 * that app is signed in to. Zoom's API is never called here, so no start_url,
 * ZAK or host role can reach the teacher; a manager or admin starts the class
 * (the start route) and makes the teacher co-host inside Zoom.
 *
 * Open in the same window as students. If the class has not been started yet,
 * Zoom holds the teacher on "waiting for the host". Not student attendance,
 * so no SessionJoinIntent is written.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getSessionIdentity(request);
  if (!identity) return lmsNotice(401, "Please sign in", "Sign in with your teacher account to join this class.", { href: "/login", label: "Sign in" });
  if (!(await hostsForIdentity(identity)).length) return lmsNotice(403, "Teachers only", "Only a teacher can join a class from here.");

  const session = await prisma.lmsSession.findUnique({
    where: { id },
    select: { id: true, title: true, startsAt: true, durationMin: true, status: true, joinUrlEncrypted: true },
  });
  if (!session) return lmsNotice(404, "Class not found", "This class link is not valid.");
  if (session.status === "CANCELLED") return lmsNotice(410, "Class cancelled", `"${session.title}" has been cancelled.`);

  const window = studentJoinWindow(session);
  if (window === "ended") return lmsNotice(409, "Class has ended", `"${session.title}" has ended.`);
  if (window === "not_open")
    return lmsNotice(409, "Not open yet", `"${session.title}" opens for joining at ${utcLabel(joinOpensAt(session))}, ${JOIN_OPENS_MINUTES_BEFORE} minutes before it starts, or as soon as a manager or admin starts it.`);

  if (!session.joinUrlEncrypted) return lmsNotice(503, "Not ready", "This class has no Zoom meeting yet.");
  let joinUrl: string;
  try {
    joinUrl = decryptField(session.joinUrlEncrypted, sessionFieldContext(session.id, "joinUrl"));
  } catch (error) {
    console.error("[lms-teacher-join] join URL unavailable for session", session.id, error instanceof Error ? error.name : "error");
    return lmsNotice(503, "Not available", "The class link could not be opened.");
  }
  if (!isPlainJoinUrl(joinUrl)) {
    console.error("[lms-teacher-join] stored join URL is not a plain Zoom join link for session", session.id);
    return lmsNotice(503, "Not available", "The class link could not be opened.");
  }
  return lmsRedirect(joinUrl);
}
