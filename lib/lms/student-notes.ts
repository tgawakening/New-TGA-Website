import "server-only";
import { prisma } from "@/lib/prisma";
import { sirahStudentCohortAccess } from "@/lib/lms/access";
import { teacherProgressCohorts } from "@/lib/lms/student-progress";
import { taskAdminRole } from "@/lib/lms/task-admin-access";
import { getSessionIdentity } from "@/lib/auth/session";
import { getCurrentAdmin } from "@/lib/auth/admin-session";

/** Prefix makes the two independent lesson namespaces unambiguous. */
export async function studentNoteTarget(studentId: string, scope: string) {
  if (!/^[ls]_[A-Za-z0-9_-]{1,189}$/.test(scope)) return null;
  const access = await sirahStudentCohortAccess(studentId);
  if (!access.allowed || !access.cohortId) return null;
  const id = scope.slice(2);
  if (scope.startsWith("s_")) {
    const session = await prisma.lmsSession.findFirst({ where: { id, cohortId: access.cohortId }, select: { id: true } });
    return session ? { cohortId: access.cohortId, sessionId: id, lessonId: null } : null;
  }
  const lesson = await prisma.sirahLesson.findUnique({ where: { id }, select: { id: true } });
  return lesson ? { cohortId: access.cohortId, lessonId: id, sessionId: null } : null;
}

export async function reviewScope() {
  const identity = await getSessionIdentity();
  if (await taskAdminRole()) {
    const admin = await getCurrentAdmin();
    return { all: true, cohorts: [] as string[], reviewer: identity?.email ?? admin?.email ?? "" };
  }
  if (!identity) return null;
  const cohorts = await teacherProgressCohorts(identity);
  return cohorts.length ? { all: false, cohorts, reviewer: identity.email } : null;
}

export async function canReadNote(note: { studentId: string; cohortId: string }) {
  const identity = await getSessionIdentity();
  if (identity?.id === note.studentId) return true;
  const scope = await reviewScope();
  return Boolean(scope && (scope.all || scope.cohorts.includes(note.cohortId)));
}
