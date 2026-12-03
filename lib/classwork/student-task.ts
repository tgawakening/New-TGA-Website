import "server-only";
import { prisma } from "@/lib/prisma";
import { studentTaskDetail } from "@/lib/lms/tasks";
import { studentContent, type StudentResource } from "@/lib/lms/content";
import { loadSubmission, markFeedbackViewed, rubricById, type ReviewSubmission } from "./review";
import { parseTaskType, studentChip, studentMaySubmit, type RubricLevels, type TaskType } from "./status";
import type { TaskStatus } from "@/lib/today/types";

/* One task as its student sees it (Part B). studentTaskDetail is the gate:
 * paid + active, the student's cohort, published. Only the student's own
 * submission is ever read, and teacher feedback only once it is released. */

export type StudentTaskData = {
  task: { id: string; title: string; body: string; type: TaskType | null; dueAt: string | null; session: { id: string; title: string } | null; resources: StudentResource[] };
  chip: TaskStatus;
  maySubmit: boolean;
  submission: ReviewSubmission | null;
  rubric: RubricLevels | null;
};

export async function studentTask(userId: string, studentName: string, taskId: string, now = new Date()): Promise<StudentTaskData | null> {
  const visible = await studentTaskDetail(userId, taskId, now);
  if (!visible) return null;
  const task = await prisma.lmsTask.findUnique({
    where: { id: taskId },
    select: { id: true, title: true, body: true, type: true, dueAt: true, resourceIds: true, session: { select: { id: true, title: true } }, recording: { select: { session: { select: { id: true, title: true } } } } },
  });
  if (!task) return null;
  const row = await prisma.lmsTaskSubmission.findUnique({ where: { taskId_studentId: { taskId, studentId: userId } }, select: { id: true, status: true, reviewOutcome: true } });
  const viewer = { kind: "student" as const, actorId: userId, name: studentName };
  const submission = row ? await loadSubmission(viewer, row.id) : null;
  const chip = studentChip(row);
  if (row && (chip === "reviewed" || chip === "needs_another_try")) await markFeedbackViewed(viewer, row.id);

  // Attached resources: only ids the student could already see in their cohort.
  const ids = Array.isArray(task.resourceIds) ? (task.resourceIds as unknown[]).filter((v): v is string => typeof v === "string") : [];
  const resources = ids.length ? (await studentContent(userId, now)).resources.filter((r) => ids.includes(r.id)) : [];
  return {
    task: {
      id: task.id,
      title: task.title,
      body: task.body,
      type: parseTaskType(task.type),
      dueAt: task.dueAt?.toISOString() ?? null,
      session: task.session ?? task.recording?.session ?? null,
      resources,
    },
    chip,
    maySubmit: studentMaySubmit(row),
    submission,
    // The scale the score was actually given on, even if the task has since changed rubric.
    rubric: submission?.score != null ? (await rubricById(submission.scoreRubricId)).levels : null,
  };
}
