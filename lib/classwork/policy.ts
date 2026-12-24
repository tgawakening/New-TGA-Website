import "server-only";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { taskAdminRole } from "@/lib/lms/task-admin-access";
import { mayReviewStudent, type ReviewScope } from "@/lib/lms/review-rules";
import { staffReviewScope } from "@/lib/lms/review-scope";
import { teacherMayReadSubmission, teacherProgressCohorts } from "@/lib/lms/student-progress";
import { isAssignedHost, sirahStudentCohortAccess } from "@/lib/lms/access";
import { studentTaskDetail } from "@/lib/lms/tasks";

/* Who may see and who may review a task submission. Server-side and
 * authoritative: every classwork route and action calls these BEFORE it
 * returns data or signs a URL. Built only from the existing rules:
 *   staff    taskAdminRole(): Super Admin, or a Manager (SIRAH_REVIEWER), for
 *            the students lib/lms/review-scope allows: a Manager only those
 *            assigned to them, and never their own account
 *   teacher  the class's teacher: the host of the task's session, when the
 *            task belongs to a session (or a recording of one); otherwise the
 *            existing cohort rule (teacherMayReadSubmission). In both cases the
 *            student must be enrolled in a cohort the teacher teaches.
 *   student  only their own submission, and only while the task is visible to
 *            them (paid + active, their cohort, published: studentTaskDetail).
 * There is no student-to-student path anywhere. */

export type Reviewer =
  | { kind: "staff"; role: "SUPER_ADMIN" | "MANAGER"; actorId: string; name: string; scope: ReviewScope }
  | { kind: "teacher"; actorId: string; email: string; name: string; cohorts: string[] };

export type Viewer = Reviewer | { kind: "student"; actorId: string; name: string };

const ID = /^[A-Za-z0-9_-]{1,191}$/;
export const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

/** The signed-in reviewer, or null. The env Super Admin has no user row: "super-admin". */
export async function currentReviewer(): Promise<Reviewer | null> {
  const [role, identity] = await Promise.all([taskAdminRole(), getSessionIdentity()]);
  if (role) return { kind: "staff", role, actorId: identity?.id ?? "super-admin", name: identity?.fullName ?? "Super Admin", scope: await staffReviewScope(role, identity) };
  if (!identity) return null;
  const cohorts = await teacherProgressCohorts(identity);
  return cohorts.length ? { kind: "teacher", actorId: identity.id, email: identity.email, name: identity.fullName, cohorts } : null;
}

export async function currentViewer(): Promise<Viewer | null> {
  const reviewer = await currentReviewer();
  if (reviewer) return reviewer;
  const identity = await getSessionIdentity();
  return identity ? { kind: "student", actorId: identity.id, name: identity.fullName } : null;
}

/** Staff who are also students open their own work as the student they are:
 * they cannot review it, and see feedback only once it is released. */
export function viewerOf(viewer: Viewer | null, submission: { studentId: string } | null): Viewer | null {
  if (viewer?.kind !== "staff" || viewer.actorId !== submission?.studentId || mayReviewStudent(viewer.scope, { id: submission.studentId })) return viewer;
  return { kind: "student", actorId: viewer.actorId, name: viewer.name };
}

type SubmissionRef = { id: string; taskId: string; studentId: string };

export async function loadSubmissionRef(submissionId: string): Promise<SubmissionRef | null> {
  if (!isId(submissionId)) return null;
  return prisma.lmsTaskSubmission.findUnique({ where: { id: submissionId }, select: { id: true, taskId: true, studentId: true } });
}

/** The session a task hangs off: its own, or its recording's. Null for a standalone recording task. */
export async function taskSessionId(taskId: string) {
  const task = await prisma.lmsTask.findUnique({ where: { id: taskId }, select: { sessionId: true, recording: { select: { sessionId: true } } } });
  return task?.sessionId ?? task?.recording?.sessionId ?? null;
}

/** May this teacher review work on this task at all (before looking at a student)? */
export async function teacherOwnsTask(reviewer: Extract<Reviewer, { kind: "teacher" }>, taskId: string) {
  const sessionId = await taskSessionId(taskId);
  if (sessionId) {
    const session = await prisma.lmsSession.findUnique({ where: { id: sessionId }, select: { cohortId: true, zoomHost: { select: { email: true, active: true, userId: true } } } });
    return Boolean(session && isAssignedHost({ id: reviewer.actorId, email: reviewer.email }, session.zoomHost) && reviewer.cohorts.includes(session.cohortId));
  }
  // A standalone recording task has no single class: any teacher of the student's cohort (checked per submission).
  return true;
}

export async function canReviewSubmission(reviewer: Reviewer | Viewer | null, submission: SubmissionRef | null): Promise<boolean> {
  if (!reviewer || !submission) return false;
  if (reviewer.kind === "staff") return mayReviewStudent(reviewer.scope, { id: submission.studentId });
  // Only staff and teachers ever review; a student viewer is refused outright.
  if (reviewer.kind !== "teacher") return false;
  if (!(await teacherOwnsTask(reviewer, submission.taskId))) return false;
  return teacherMayReadSubmission({ id: reviewer.actorId, email: reviewer.email }, submission.studentId, submission.taskId);
}

export async function canViewSubmission(viewer: Viewer | null, submission: SubmissionRef | null): Promise<boolean> {
  if (!viewer || !submission) return false;
  if (viewer.kind === "student") {
    if (viewer.actorId !== submission.studentId) return false;
    return Boolean(await studentTaskDetail(viewer.actorId, submission.taskId));
  }
  return canReviewSubmission(viewer, submission);
}

/** May this reviewer open the task's review workspace (and see its roster)? */
export async function canReviewTask(reviewer: Reviewer | Viewer | null, taskId: string) {
  if (!reviewer || !isId(taskId)) return false;
  if (reviewer.kind === "staff") return true;
  if (reviewer.kind !== "teacher") return false;
  return teacherOwnsTask(reviewer, taskId);
}

/** A student's paid + active cohort, or null. Every student action checks this first. */
export async function studentCohort(userId: string, now = new Date()) {
  const access = await sirahStudentCohortAccess(userId, now);
  return access.allowed && access.cohortId ? access.cohortId : null;
}
