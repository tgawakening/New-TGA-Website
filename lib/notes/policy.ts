import "server-only";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { isAssignedHost } from "@/lib/lms/access";
import { lmsSessionsAvailable } from "@/lib/lms/schedule";
import { lmsContentAvailable } from "@/lib/lms/content";
import { studentStandaloneRecordings } from "@/lib/lms/external-recordings";
import { currentReviewer, isId, studentCohort, type Reviewer } from "@/lib/classwork/policy";

/* Who may read and write student class notes (ClassNote / ClassNoteFile).
 * Server-side and authoritative: every notes route, action and page calls
 * these BEFORE it returns data or signs a URL. Built only from existing rules:
 *   student  writes and reads only their OWN note, and only for a class
 *            (LmsSession) of their paid + active cohort that is not cancelled
 *            (the same sessions the class page shows them), or for a
 *            standalone recording (LmsResource) they may watch: the scope id
 *            in ClassNote.sessionId is then the recording's id.
 *   teacher  reads (never writes) the notes of a class they teach: they are
 *            the session's assigned, active host AND the session's cohort is
 *            one they teach (the Review queue's rule for a session task).
 *   staff    Super Admin or Manager (taskAdminRole) read every class's notes.
 * There is no student-to-student path anywhere: a student's identity only
 * ever matches rows where studentUserId is their own id. */

export type NoteSessionRef = { sessionId: string; cohortId: string };

/** The note scope a student may keep notes for, or null: a class (session)
 * of theirs, or else a standalone recording they may watch. */
export async function studentNoteSession(userId: string, sessionId: string, now = new Date()): Promise<NoteSessionRef | null> {
  return (await studentClassSession(userId, sessionId, now)) ?? (await studentStandaloneRecordingScope(userId, sessionId, now));
}

/** A published standalone recording this student may watch: the same rule as
 * recordingPage (content available + studentStandaloneRecordings, i.e. paid +
 * active cohort). Its id is the note scope; the cohort is the student's. */
async function studentStandaloneRecordingScope(userId: string, recordingId: string, now: Date): Promise<NoteSessionRef | null> {
  if (!isId(userId) || !isId(recordingId)) return null;
  if (!(await lmsContentAvailable())) return null;
  const cohortId = await studentCohort(userId, now);
  if (!cohortId) return null;
  const recordings = await studentStandaloneRecordings(userId, now);
  return recordings.some((r) => r.id === recordingId) ? { sessionId: recordingId, cohortId } : null;
}

/** The class (session) a student may keep notes for, or null. */
async function studentClassSession(userId: string, sessionId: string, now: Date): Promise<NoteSessionRef | null> {
  if (!isId(userId) || !isId(sessionId)) return null;
  if (!(await lmsSessionsAvailable())) return null;
  const cohortId = await studentCohort(userId, now);
  if (!cohortId) return null;
  const session = await prisma.lmsSession.findFirst({ where: { id: sessionId, cohortId }, select: { id: true, cohortId: true, status: true } });
  if (!session || session.status === "CANCELLED") return null;
  return { sessionId: session.id, cohortId: session.cohortId };
}

/** May this reviewer read the notes of this class? */
export async function reviewerMayReadSession(reviewer: Reviewer | null, sessionId: string): Promise<boolean> {
  if (!reviewer || !isId(sessionId)) return false;
  if (reviewer.kind === "staff") return true;
  if (reviewer.kind !== "teacher") return false;
  const session = await prisma.lmsSession.findUnique({ where: { id: sessionId }, select: { cohortId: true, zoomHost: { select: { email: true, active: true, userId: true } } } });
  return Boolean(session && isAssignedHost({ id: reviewer.actorId, email: reviewer.email }, session.zoomHost) && reviewer.cohorts.includes(session.cohortId));
}

/** The classes whose notes this reviewer may read: null = every class (staff). */
export async function reviewerSessionIds(reviewer: Reviewer): Promise<string[] | null> {
  if (reviewer.kind === "staff") return null;
  const identity = { id: reviewer.actorId, email: reviewer.email };
  const hosts = (await prisma.zoomHost.findMany({ where: { active: true }, select: { id: true, email: true, active: true, userId: true } })).filter((h) => isAssignedHost(identity, h));
  if (!hosts.length || !reviewer.cohorts.length) return [];
  const sessions = await prisma.lmsSession.findMany({ where: { zoomHostId: { in: hosts.map((h) => h.id) }, cohortId: { in: reviewer.cohorts } }, select: { id: true } });
  return sessions.map((s) => s.id);
}

export type NoteFileAccess = {
  file: { id: string; noteId: string; fileKey: string; fileName: string; contentType: string; sizeBytes: number; previewKey: string | null; previewStatus: string | null; thumbnailKey: string | null; pageCount: number | null; previewError: string | null };
  role: "owner" | "reviewer";
};

/** The gate for one note file. Runs before anything is signed; a foreign,
 * missing or out-of-scope file all look the same (null) to the caller. */
export async function noteFileAccess(fileId: string): Promise<NoteFileAccess | null> {
  if (!isId(fileId)) return null;
  const file = await prisma.classNoteFile.findUnique({ where: { id: fileId } });
  if (!file) return null;
  const note = await prisma.classNote.findUnique({ where: { id: file.noteId }, select: { sessionId: true, studentUserId: true } });
  if (!note) return null;
  const identity = await getSessionIdentity();
  if (identity && identity.id === note.studentUserId && (await studentNoteSession(identity.id, note.sessionId))) return { file, role: "owner" };
  if (await reviewerMayReadSession(await currentReviewer(), note.sessionId)) return { file, role: "reviewer" };
  return null;
}
