import "server-only";
import { prisma } from "@/lib/prisma";
import { sirahStudentCohortAccess } from "@/lib/lms/access";
import { studentTaskList } from "@/lib/lms/tasks";
import { loadSubmission, rubricById, voiceNoteUrl, type ReviewSubmission } from "@/lib/classwork/review";
import { canViewSubmission, loadSubmissionRef } from "@/lib/classwork/policy";
import { parseTaskType, studentChip, type RubricLevels, type TaskType } from "@/lib/classwork/status";
import { buildPreviewPayload, PREVIEW_URL_SECONDS } from "@/lib/files/preview-payload";
import { parsePreviewStatus } from "@/lib/files/preview-status";
import { fileStore } from "@/lib/files/storage";
import type { TaskStatus } from "@/lib/today/types";
import { canViewSponsoredProgress } from "./policy";

/* The sponsor dashboard (read-only). canViewSponsoredProgress runs first for
 * every student. A sponsor sees what the student themselves can see: their
 * enrolment, progress, their submitted work and feedback the teacher has
 * RELEASED to them. Staff-private notes and unreleased feedback are filtered
 * by the same student-view rules as the student's own page (loadSubmission
 * with the student's view). Nothing here writes to the student's records:
 * feedback is never marked "viewed" on the student's behalf. */

export type SponsoredStudentSummary = {
  id: string;
  name: string;
  enrolled: boolean;
  cohort: string | null;
  since: string;
  lessons: { done: number; total: number };
  classes: { attended: number; held: number };
  recordings: { watched: number };
  tasks: { total: number; submitted: number; reviewed: number; needsAnotherTry: number; notStarted: number };
  lastActivity: string | null;
};

export type SponsoredTask = {
  id: string;
  title: string;
  type: TaskType | null;
  dueAt: string | null;
  chip: TaskStatus;
  submittedAt: string | null;
};

export type SponsoredStudentDetail = SponsoredStudentSummary & {
  tasks_: SponsoredTask[];
  /** The submission opened on the page (?task=...): files and released feedback only. */
  focus: { task: SponsoredTask; submission: ReviewSubmission; rubric: RubricLevels | null } | null;
};

async function links(sponsorUserId: string) {
  return prisma.sponsorLink.findMany({ where: { sponsorUserId, status: "ACTIVE" }, orderBy: { startedAt: "asc" }, select: { studentUserId: true, startedAt: true } });
}

async function summary(studentId: string, since: Date, now: Date): Promise<{ summary: SponsoredStudentSummary; tasks: SponsoredTask[] } | null> {
  const user = await prisma.user.findUnique({ where: { id: studentId }, select: { id: true, fullName: true } });
  if (!user) return null;
  const [access, tasks, lessonsTotal, lessonsDone, watched] = await Promise.all([
    sirahStudentCohortAccess(studentId, now),
    studentTaskList(studentId, now),
    prisma.sirahLesson.count({ where: { scheduledAt: { lte: now } } }),
    prisma.sirahLessonProgress.count({ where: { studentId, completedAt: { not: null } } }),
    prisma.recordingWatch.count({ where: { studentUserId: studentId, watchedAt: { not: null } } }),
  ]);
  const [held, attended, lastSubmission] = await Promise.all([
    access.cohortId ? prisma.lmsSession.count({ where: { cohortId: access.cohortId, startsAt: { lte: now }, status: { not: "CANCELLED" } } }) : 0,
    prisma.attendance.count({ where: { userId: studentId } }),
    prisma.lmsTaskSubmission.findFirst({ where: { studentId }, orderBy: { submittedAt: "desc" }, select: { submittedAt: true } }),
  ]);
  const rows: SponsoredTask[] = tasks.map((t) => {
    const sub = t.submissions[0] ?? null;
    return { id: t.id, title: t.title, type: parseTaskType(t.type), dueAt: t.dueAt?.toISOString() ?? null, chip: studentChip(sub), submittedAt: sub?.submittedAt.toISOString() ?? null };
  });
  const count = (c: TaskStatus) => rows.filter((r) => r.chip === c).length;
  return {
    summary: {
      id: user.id,
      name: user.fullName,
      enrolled: access.allowed,
      cohort: access.cohortId,
      since: since.toISOString(),
      lessons: { done: Math.min(lessonsDone, lessonsTotal), total: lessonsTotal },
      classes: { attended: Math.min(attended, held), held },
      recordings: { watched },
      tasks: { total: rows.length, submitted: count("submitted"), reviewed: count("reviewed"), needsAnotherTry: count("needs_another_try"), notStarted: count("not_started") },
      lastActivity: lastSubmission?.submittedAt.toISOString() ?? null,
    },
    tasks: rows,
  };
}

export async function sponsoredStudents(sponsorUserId: string, now = new Date()): Promise<SponsoredStudentSummary[]> {
  const out: SponsoredStudentSummary[] = [];
  for (const link of await links(sponsorUserId)) {
    // The policy check, per student, before anything about them is read.
    if (!(await canViewSponsoredProgress(sponsorUserId, link.studentUserId))) continue;
    const s = await summary(link.studentUserId, link.startedAt, now);
    if (s) out.push(s.summary);
  }
  return out;
}

export async function sponsoredStudent(sponsorUserId: string, studentId: string, taskId: string | null, now = new Date()): Promise<SponsoredStudentDetail | null> {
  if (!(await canViewSponsoredProgress(sponsorUserId, studentId))) return null;
  const link = await prisma.sponsorLink.findFirst({ where: { sponsorUserId, studentUserId: studentId, status: "ACTIVE" }, orderBy: { startedAt: "asc" }, select: { startedAt: true } });
  const s = await summary(studentId, link?.startedAt ?? now, now);
  if (!s) return null;
  let focus: SponsoredStudentDetail["focus"] = null;
  const task = taskId ? s.tasks.find((t) => t.id === taskId) : null;
  if (task && task.chip !== "not_started") {
    const row = await prisma.lmsTaskSubmission.findUnique({ where: { taskId_studentId: { taskId: task.id, studentId } }, select: { id: true } });
    // The student's own view: staff-private notes and unreleased feedback never load.
    const submission = row ? await loadSubmission({ kind: "student", actorId: studentId, name: s.summary.name }, row.id) : null;
    if (submission) {
      const released = task.chip === "reviewed" || task.chip === "needs_another_try";
      focus = {
        task,
        submission: { ...submission, comments: submission.comments.map((c) => ({ ...c, mine: false })) },
        rubric: released && submission.score != null ? (await rubricById(submission.scoreRubricId)).levels : null,
      };
    }
  }
  return { ...s.summary, tasks_: s.tasks, focus };
}

/* ---------- submitted files for the read-only viewer ---------- */

async function fileAccess(sponsorUserId: string | null, fileId: string) {
  if (!sponsorUserId || !/^[A-Za-z0-9_-]{1,191}$/.test(fileId)) return null;
  const file = await prisma.lmsTaskAttachment.findUnique({ where: { id: fileId } });
  if (!file) return null;
  const ref = await loadSubmissionRef(file.submissionId);
  if (!ref) return null;
  // Sponsor link first, then the student's own visibility rule for that work.
  if (!(await canViewSponsoredProgress(sponsorUserId, ref.studentId))) return null;
  if (!(await canViewSubmission({ kind: "student", actorId: ref.studentId, name: "" }, ref))) return null;
  return file;
}

export async function sponsorFilePayload(sponsorUserId: string | null, fileId: string) {
  const file = await fileAccess(sponsorUserId, fileId);
  if (!file) return null;
  return buildPreviewPayload({
    target: "task-file",
    id: file.id,
    title: file.filename,
    file: { bucket: "attachment", key: file.storageKey, contentType: file.contentType, filename: file.filename, size: file.sizeBytes },
    state: file,
    // Read-only for sponsors: view in the app, no download, no retry.
    allowDownload: false,
    canRetry: false,
  });
}

export async function sponsorFileThumbnail(sponsorUserId: string | null, fileId: string) {
  const file = await fileAccess(sponsorUserId, fileId);
  if (!file?.thumbnailKey || parsePreviewStatus(file.previewStatus) !== "READY") return null;
  return fileStore("attachment").sign({ key: file.thumbnailKey, contentType: "image/png", filename: "thumbnail.png", inline: true, expiresIn: PREVIEW_URL_SECONDS });
}

/** A released voice note on a sponsored student's work: sponsor link first,
 * then the student's own rule (released, never a staff-private note). */
export async function sponsorVoiceNoteUrl(sponsorUserId: string | null, commentId: string) {
  if (!sponsorUserId || !/^[A-Za-z0-9_-]{1,191}$/.test(commentId)) return null;
  const comment = await prisma.submissionComment.findUnique({ where: { id: commentId }, select: { submissionId: true } });
  const ref = comment ? await loadSubmissionRef(comment.submissionId) : null;
  if (!ref || !(await canViewSponsoredProgress(sponsorUserId, ref.studentId))) return null;
  return voiceNoteUrl({ kind: "student", actorId: ref.studentId, name: "" }, commentId);
}
