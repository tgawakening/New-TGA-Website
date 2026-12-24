import "server-only";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { progressStaffAllowed, reviewsForSubmissions } from "@/lib/lms/submission-reviews";
import { hostsForIdentity } from "@/lib/lms/schedule";
import { sirahStudentCohortAccess } from "@/lib/lms/access";
import { courseAccessStarts } from "@/lib/lms/access-start";
import { cohortStudents } from "@/lib/lms/cohort-students";
import { tasksAvailable, visibleWhere } from "@/lib/lms/tasks";
import { SIRAH_BATCH, SIRAH_SLUG } from "@/lib/sirah/catalog";

export type ProgressScope = { kind: "admin" | "teacher"; cohorts: string[] };

/** The cohorts of the sessions these active hosts teach. A batch delivered as
 * standalone recordings has no sessions, so with none at all the hosts get the
 * configured cohorts instead. That suits the single-cohort setup; concurrent
 * cohorts would need an explicit host-to-cohort assignment. */
async function cohortsForHosts(hosts: { id: string }[]) {
  if (!hosts.length) return [];
  const rows = await prisma.lmsSession.findMany({
    where: { zoomHostId: { in: hosts.map((host) => host.id) } },
    select: { cohortId: true }, distinct: ["cohortId"],
  });
  if (rows.length) return rows.map((row) => row.cohortId).sort();
  const configured = await prisma.sirahCohort.findMany({ select: { batchCode: true } });
  return [...new Set([SIRAH_BATCH, ...configured.map((cohort) => cohort.batchCode)])].sort();
}

/** The cohorts a teacher (an active host) may see; none for anyone else. */
export async function teacherProgressCohorts(identity: { id: string; email: string } | null) {
  return cohortsForHosts(await hostsForIdentity(identity));
}

export async function progressScope(kind: "admin" | "teacher"): Promise<ProgressScope | null> {
  if (kind === "admin") {
    if (!await progressStaffAllowed()) return null;
    const [cohorts, orders] = await Promise.all([
      prisma.sirahCohort.findMany({ select: { batchCode: true } }),
      prisma.sirahOrder.findMany({ where: { course: { slug: SIRAH_SLUG }, archivedAt: null }, select: { batchCode: true }, distinct: ["batchCode"] }),
    ]);
    return { kind, cohorts: [...new Set([SIRAH_BATCH, ...cohorts.map((c) => c.batchCode), ...orders.map((o) => o.batchCode)])].sort() };
  }
  const identity = await getSessionIdentity();
  if (!identity) return null;
  const hosts = await hostsForIdentity(identity);
  if (!hosts.length) return null;
  return { kind, cohorts: await cohortsForHosts(hosts) };
}

/** A file's task and student must belong to a cohort assigned to the host. */
export async function teacherMayReadSubmission(identity: { id: string; email: string } | null, studentId: string, taskId: string) {
  if (!identity) return false;
  const [cohorts, student] = await Promise.all([teacherProgressCohorts(identity), sirahStudentCohortAccess(studentId)]);
  if (!student.allowed || !student.cohortId || !cohorts.includes(student.cohortId)) return false;
  return Boolean(await prisma.lmsTask.findFirst({ where: { id: taskId, OR: [
    { session: { is: { cohortId: student.cohortId } } },
    { recording: { is: { session: { cohortId: student.cohortId } } } },
    { externalRecording: { is: { kind: "LINK", contentType: "video/x-external-recording", parentRecordingId: null, OR: [{ session: { is: { cohortId: student.cohortId } } }, { sessionId: null, cohortId: null }] } } },
  ] }, select: { id: true } }));
}

export async function cohortProgress(cohort: string, now = new Date()) {
  if (!await tasksAvailable()) return null;
  const [students, tasks, visible] = await Promise.all([
    cohortStudents(cohort, now),
    // Preserve prior submissions even when a task was later unpublished.
    prisma.lmsTask.findMany({ where: { OR: [
      { session: { is: { cohortId: cohort } } },
      { recording: { is: { session: { cohortId: cohort } } } },
      { externalRecording: { is: { kind: "LINK", contentType: "video/x-external-recording", parentRecordingId: null, OR: [{ session: { is: { cohortId: cohort } } }, { sessionId: null, cohortId: null }] } } },
    ] }, orderBy: { createdAt: "asc" },
      select: { id: true, title: true, scoreType: true, publishedAt: true, session: { select: { title: true } }, recording: { select: { session: { select: { title: true } } } }, externalRecording: { select: { title: true, session: { select: { title: true } } } } } }),
    prisma.lmsTask.findMany({ where: visibleWhere(cohort, now), select: { id: true } }),
  ]);
  const accessStarts = await courseAccessStarts(students.map((student) => student.id));
  const submissions = students.length && tasks.length ? await prisma.lmsTaskSubmission.findMany({
    where: { studentId: { in: students.map((student) => student.id) }, taskId: { in: tasks.map((task) => task.id) } },
    select: { id: true, studentId: true, taskId: true, answer: true, link: true, submittedAt: true, attachments: { select: { id: true, filename: true, contentType: true, sizeBytes: true }, orderBy: { createdAt: "asc" } } },
  }) : [];
  const reviews = await reviewsForSubmissions(submissions.map((entry) => entry.id));
  const available = new Set(visible.map((task) => task.id));
  const submitted = new Set(submissions.map((entry) => entry.taskId));
  return { cohort, students: students.map((student) => ({ ...student, accessStart: accessStarts.get(student.id) ?? null })), tasks: tasks.filter((task) => available.has(task.id) || submitted.has(task.id)).map((task) => ({ id: task.id, title: task.title, scoreType: task.scoreType, publishedAt: task.publishedAt, available: available.has(task.id), classTitle: task.session?.title ?? task.recording?.session.title ?? task.externalRecording?.session?.title ?? task.externalRecording?.title ?? "Class" })), submissions: submissions.map((entry) => ({ ...entry, reviews: reviews.get(entry.id) ?? [] })) };
}
