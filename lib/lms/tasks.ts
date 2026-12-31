import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sirahStudentCohortAccess } from "./access";
import { hiddenFromStudent, studentMaySubmit } from "@/lib/classwork/status";
import { checkHandinLink } from "@/lib/classwork/handin-link";

const marker = "video/x-external-recording";
const idPattern = /^[A-Za-z0-9_-]{1,191}$/;

export async function tasksAvailable() {
  try { await prisma.lmsTask.findFirst({ select: { id: true } }); await prisma.lmsTaskSubmission.findFirst({ select: { id: true } }); return true; }
  catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021") return false; throw error; }
}

/** Exactly one existing class target. A published external link must remain a recording. */
export async function taskTarget(value: string) {
  const [kind, id, extra] = value.split(":");
  if (extra || !id || !idPattern.test(id)) throw new Error("Choose a valid class or recording.");
  if (kind === "session" && await prisma.lmsSession.findUnique({ where: { id }, select: { id: true } })) return { sessionId: id, recordingId: null, externalRecordingId: null };
  if (kind === "recording" && await prisma.recording.findUnique({ where: { id }, select: { id: true } })) return { sessionId: null, recordingId: id, externalRecordingId: null };
  if (kind === "external" && await prisma.lmsResource.findFirst({ where: { id, kind: "LINK", contentType: marker, parentRecordingId: null, OR: [{ sessionId: { not: null } }, { sessionId: null, cohortId: null }] }, select: { id: true } })) return { sessionId: null, recordingId: null, externalRecordingId: id };
  throw new Error("That class or recording is no longer available.");
}

export function validateTask(title: string, body: string) {
  title = title.trim(); body = body.trim();
  if (!title || title.length > 191 || !body || body.length > 50000) throw new Error("Enter a title (up to 191 characters) and task instructions (up to 50,000 characters).");
  return { title, body };
}

/** `allowEmpty`: typed notes are optional when the submission has files. */
export function validateAnswer(answer: string, link: string, allowEmpty = false) {
  answer = answer.trim();
  if ((!answer && !allowEmpty) || answer.length > 50000) throw new Error("Enter an answer of up to 50,000 characters.");
  const checked = checkHandinLink(link);
  if (!checked.ok) throw new Error(checked.error);
  return { answer, link: checked.link };
}

export function visibleWhere(cohortId: string, now: Date): Prisma.LmsTaskWhereInput {
  return {
    publishedAt: { lte: now },
    OR: [
      { session: { is: { cohortId } } },
      { recording: { is: { status: "READY", visibility: "PUBLISHED", session: { cohortId } } } },
      { externalRecording: { is: { kind: "LINK", contentType: marker, visibility: "PUBLISHED", parentRecordingId: null, OR: [{ session: { is: { cohortId } } }, { sessionId: null, cohortId: null }] } } },
    ],
  };
}

/** The caller must supply the authenticated student's ID, never an ID from form input. */
export async function studentTaskList(studentId: string, now = new Date()) {
  const access = await sirahStudentCohortAccess(studentId, now);
  if (!access.allowed || !access.cohortId || !(await tasksAvailable())) return [];
  const tasks = await prisma.lmsTask.findMany({
    where: visibleWhere(access.cohortId, now),
    select: { id: true, title: true, type: true, dueAt: true, sessionId: true, recordingId: true, externalRecordingId: true, submissions: { where: { studentId }, select: { submittedAt: true, status: true, reviewOutcome: true } } },
    orderBy: { createdAt: "asc" },
  });
  return tasks.filter((task) => !hiddenFromStudent(task));
}

export async function studentTaskDetail(studentId: string, taskId: string, now = new Date()) {
  if (!idPattern.test(taskId)) return null;
  const access = await sirahStudentCohortAccess(studentId, now);
  if (!access.allowed || !access.cohortId || !(await tasksAvailable())) return null;
  const task = await prisma.lmsTask.findFirst({
    where: { id: taskId, ...visibleWhere(access.cohortId, now) },
    select: { id: true, title: true, body: true, type: true, submissions: { where: { studentId }, select: { answer: true, link: true, submittedAt: true, attachments: { select: { id: true, filename: true } } } } },
  });
  return task && !hiddenFromStudent(task) ? task : null;
}

/**
 * Submit (or resubmit) the signed-in student's work: up to 5 files and/or a
 * shared Google Docs link. Typed notes are no longer collected: the student
 * forms pass `answer` null, which leaves any notes already saved untouched
 * (a new row stores ""), so earlier submissions still show them. Phase 3 review rules (lib/classwork/status): editable until a
 * teacher starts reviewing, then locked until feedback comes back as "Needs
 * another try". Every (re)submission is status SUBMITTED. Returns the new
 * attachment ids so the caller can queue their previews.
 */
export async function submitTask(studentId: string, taskId: string, answer: string | null, link: string, attachments: { key: string; filename: string; type: string; size: number }[] = []) {
  const typed = answer !== null;
  const input = validateAnswer(answer ?? "", link, true);
  const access = await sirahStudentCohortAccess(studentId);
  if (!idPattern.test(taskId) || !access.allowed || !access.cohortId || !(await tasksAvailable())) throw new Error("This task is not available.");
  const cohortId = access.cohortId;
  return prisma.$transaction(async (tx) => {
    // Serialize submissions with unpublishing the task; no unchecked task ID can be written.
    await tx.$queryRaw`SELECT id FROM LmsTask WHERE id = ${taskId} FOR UPDATE`;
    const task = await tx.lmsTask.findFirst({ where: { id: taskId, ...visibleWhere(cohortId, new Date()) }, select: { id: true } });
    if (!task) throw new Error("This task is not available.");
    const previous = await tx.lmsTaskSubmission.findUnique({ where: { taskId_studentId: { taskId, studentId } }, select: { id: true, status: true, reviewOutcome: true } });
    if (previous && !studentMaySubmit(previous)) throw new Error("Your teacher is looking at this work now. You can change it if they send it back.");
    const kept = previous ? await tx.lmsTaskAttachment.count({ where: { submissionId: previous.id } }) : 0;
    if (!input.answer && !input.link && !attachments.length && !kept) throw new Error(typed ? "Write your answer or attach a photo or file." : "Attach a file or paste a Google Docs link.");
    const cycle = { status: "SUBMITTED", reviewOutcome: null, reviewedAt: null, reviewedByUserId: null };
    const submission = await tx.lmsTaskSubmission.upsert({
      where: { taskId_studentId: { taskId, studentId } },
      create: { taskId, studentId, ...input, ...cycle },
      update: { ...(typed ? input : { link: input.link }), ...cycle, submittedAt: new Date() },
    });
    const attachmentIds: string[] = [];
    if (attachments.length) {
      if (kept + attachments.length > 5) throw new Error("A submission can have up to 5 files.");
      for (const file of attachments) {
        const row = await tx.lmsTaskAttachment.create({ data: { submissionId: submission.id, storageKey: file.key, filename: file.filename, contentType: file.type, sizeBytes: file.size, previewStatus: "PENDING" }, select: { id: true } });
        attachmentIds.push(row.id);
      }
    }
    return { submissionId: submission?.id as string | undefined, attachmentIds };
  });
}
