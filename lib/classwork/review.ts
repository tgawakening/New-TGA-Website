import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { fileStore } from "@/lib/files/storage";
import { dedupeKey } from "@/lib/lms/notifications";
import { canReviewSubmission, canReviewTask, canViewSubmission, isId, loadSubmissionRef, viewerOf, type Reviewer, type Viewer } from "./policy";
import {
  AnnotationType,
  DEFAULT_COMMENT_BANK,
  BUILT_IN_RUBRIC_NAME,
  DEFAULT_RUBRIC,
  parseOutcome,
  parseStatus,
  READY_TO_RELEASE,
  RubricLevels,
  UNREVIEWED,
  type ReviewOutcome,
  type SubmissionStatus,
} from "./status";

/* The review workspace's server side. Every export takes the caller's
 * Reviewer / Viewer (lib/classwork/policy) and checks it against the specific
 * submission BEFORE reading or writing anything. Feedback (staff comments,
 * annotations, rubric) stays invisible to the student until it is released. */

export class ClassworkError extends Error {}

const roleOf = (reviewer: Reviewer) => (reviewer.kind === "staff" ? reviewer.role : "TEACHER");

async function requireReview(reviewer: Reviewer | null, submissionId: string) {
  const ref = await loadSubmissionRef(submissionId);
  if (!reviewer || !ref || !(await canReviewSubmission(reviewer, ref))) throw new ClassworkError("That submission is not available.");
  return { reviewer, ref };
}

/* ---------- Rubric ---------- */

export type TaskRubric = { templateId: string | null; name: string; levels: RubricLevels };

const BUILT_IN: TaskRubric = { templateId: null, name: BUILT_IN_RUBRIC_NAME, levels: DEFAULT_RUBRIC };

function parseTemplate(template: { id: string; name: string; levels: unknown } | null): TaskRubric | null {
  const parsed = template ? RubricLevels.safeParse(template.levels) : null;
  return parsed?.success ? { templateId: template!.id, name: template!.name, levels: parsed.data } : null;
}

/**
 * The rubric a task is scored against: the template the teacher chose for it
 * (LmsTask.rubricTemplateId), else a TASK-scoped template, else the built-in
 * default. A GLOBAL template is never picked up implicitly: saving one in the
 * library must not silently change the scale on every other task.
 */
export async function rubricFor(taskId: string): Promise<TaskRubric> {
  const task = await prisma.lmsTask.findUnique({ where: { id: taskId }, select: { rubricTemplateId: true } });
  const chosen = task?.rubricTemplateId ? parseTemplate(await prisma.rubricTemplate.findFirst({ where: { id: task.rubricTemplateId, archivedAt: null } })) : null;
  return chosen ?? parseTemplate(await prisma.rubricTemplate.findFirst({ where: { scope: "TASK", taskId, archivedAt: null }, orderBy: { createdAt: "desc" } })) ?? BUILT_IN;
}

/** The rubric a score was GIVEN under (archived templates included), so an old score keeps its meaning. */
export async function rubricById(templateId: string | null): Promise<TaskRubric> {
  if (!templateId) return BUILT_IN;
  return parseTemplate(await prisma.rubricTemplate.findUnique({ where: { id: templateId } })) ?? BUILT_IN;
}

/* ---------- Loading a submission for review ---------- */

export type ReviewFile = { id: string; filename: string; contentType: string; sizeBytes: number; previewStatus: string | null; pageCount: number | null };
export type ReviewComment = { id: string; authorRole: string; authorName: string; mine: boolean; body: string | null; isPrivate: boolean; hasAudio: boolean; audioDurationMs: number | null; visible: boolean; createdAt: string };
export type ReviewAnnotation = { id: string; fileId: string; page: number; type: z.infer<typeof AnnotationType>; x: number; y: number; w: number | null; h: number | null; path: [number, number][] | null; body: string | null; color: string | null; released: boolean };

export type ReviewSubmission = {
  id: string;
  taskId: string;
  student: { id: string; name: string };
  status: SubmissionStatus;
  outcome: ReviewOutcome | null;
  submittedAt: string;
  releasedAt: string | null;
  feedbackViewedAt: string | null;
  answer: string;
  link: string | null;
  files: ReviewFile[];
  comments: ReviewComment[];
  annotations: ReviewAnnotation[];
  score: number | null;
  /** The template the score was given under (null = the built-in default). */
  scoreRubricId: string | null;
};

async function names(ids: string[]) {
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
  const map = new Map(users.map((u) => [u.id, u.fullName]));
  return (id: string) => (id === "super-admin" ? "Super Admin" : (map.get(id) ?? "Staff"));
}

function annotationView(row: Prisma.SubmissionAnnotationGetPayload<object>): ReviewAnnotation {
  const path = Array.isArray(row.pathData) ? (row.pathData as unknown[]).filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number")) : null;
  return { id: row.id, fileId: row.fileId, page: row.page, type: AnnotationType.parse(row.type), x: row.x, y: row.y, w: row.w, h: row.h, path, body: row.body, color: row.color, released: Boolean(row.visibleAt) };
}

/** Full detail for a reviewer, or for the owning student (feedback only once released). */
export async function loadSubmission(viewer: Viewer | null, submissionId: string): Promise<ReviewSubmission | null> {
  const ref = await loadSubmissionRef(submissionId);
  if (!viewer || !ref || !(await canViewSubmission(viewer, ref))) return null;
  const student = viewer.kind === "student";
  const row = await prisma.lmsTaskSubmission.findUnique({
    where: { id: ref.id },
    include: { student: { select: { id: true, fullName: true } }, attachments: { orderBy: { createdAt: "asc" } } },
  });
  if (!row) return null;
  const now = new Date();
  const [comments, annotations, score] = await Promise.all([
    prisma.submissionComment.findMany({
      where: { submissionId: ref.id, ...(student ? { isPrivate: false, OR: [{ authorUserId: viewer.actorId }, { visibleAt: { not: null, lte: now } }] } : {}) },
      orderBy: { createdAt: "asc" },
    }),
    prisma.submissionAnnotation.findMany({ where: { submissionId: ref.id, ...(student ? { visibleAt: { not: null, lte: now } } : {}) }, orderBy: { createdAt: "asc" } }),
    prisma.rubricScore.findFirst({ where: { submissionId: ref.id, ...(student ? { createdAt: { lte: row.releasedAt ?? new Date(0) } } : {}) }, orderBy: { createdAt: "desc" } }),
  ]);
  const nameOf = await names([...new Set(comments.map((c) => c.authorUserId))]);
  const released = parseStatus(row.status) === "RELEASED";
  return {
    id: row.id,
    taskId: row.taskId,
    student: { id: row.student.id, name: row.student.fullName },
    status: parseStatus(row.status),
    outcome: student && !released ? null : parseOutcome(row.reviewOutcome),
    submittedAt: row.submittedAt.toISOString(),
    releasedAt: row.releasedAt?.toISOString() ?? null,
    feedbackViewedAt: row.feedbackViewedAt?.toISOString() ?? null,
    answer: row.answer,
    link: row.link,
    files: row.attachments.map((f) => ({ id: f.id, filename: f.filename, contentType: f.contentType, sizeBytes: f.sizeBytes, previewStatus: f.previewStatus, pageCount: f.pageCount })),
    comments: comments.map((c) => ({
      id: c.id,
      authorRole: c.authorRole,
      authorName: c.authorRole === "STUDENT" ? row.student.fullName : nameOf(c.authorUserId),
      mine: c.authorUserId === viewer.actorId,
      body: c.body,
      isPrivate: c.isPrivate,
      hasAudio: Boolean(c.audioKey),
      audioDurationMs: c.audioDurationMs,
      visible: Boolean(c.visibleAt && c.visibleAt <= now),
      createdAt: c.createdAt.toISOString(),
    })),
    annotations: annotations.map(annotationView),
    score: student && !released ? null : (score?.level ?? null),
    scoreRubricId: student && !released ? null : (score?.rubricTemplateId ?? null),
  };
}

/** The student opened released feedback: record it once per release. */
export async function markFeedbackViewed(viewer: Viewer | null, submissionId: string) {
  if (!viewer || viewer.kind !== "student") return;
  const ref = await loadSubmissionRef(submissionId);
  if (!ref || !(await canViewSubmission(viewer, ref))) return;
  const row = await prisma.lmsTaskSubmission.findUnique({ where: { id: ref.id }, select: { status: true, releasedAt: true, feedbackViewedAt: true } });
  if (!row || parseStatus(row.status) !== "RELEASED" || !row.releasedAt) return;
  if (row.feedbackViewedAt && row.feedbackViewedAt >= row.releasedAt) return;
  await prisma.lmsTaskSubmission.updateMany({ where: { id: ref.id, status: "RELEASED" }, data: { feedbackViewedAt: new Date() } });
}

/* ---------- Roster: every submission on one task the reviewer may see ---------- */

export type RosterEntry = { id: string; studentName: string; status: SubmissionStatus; outcome: ReviewOutcome | null; submittedAt: string; fileCount: number; score: number | null };

export async function taskRoster(reviewer: Reviewer | null, taskId: string) {
  if (!(await canReviewTask(reviewer, taskId))) return null;
  const task = await prisma.lmsTask.findUnique({
    where: { id: taskId },
    select: { id: true, title: true, body: true, type: true, dueAt: true, sessionId: true, session: { select: { id: true, title: true, startsAt: true, cohortId: true } }, recording: { select: { session: { select: { id: true, title: true, startsAt: true, cohortId: true } } } } },
  });
  if (!task) return null;
  const rows = await prisma.lmsTaskSubmission.findMany({
    where: { taskId },
    include: { student: { select: { fullName: true } }, _count: { select: { attachments: true } } },
    orderBy: { submittedAt: "asc" },
  });
  const visible: typeof rows = [];
  for (const row of rows) if (await canReviewSubmission(reviewer, { id: row.id, taskId, studentId: row.studentId })) visible.push(row);
  const scores = visible.length ? await prisma.rubricScore.findMany({ where: { submissionId: { in: visible.map((r) => r.id) } }, orderBy: { createdAt: "desc" } }) : [];
  // A score given under a rubric the task no longer uses does not count: it needs re-scoring.
  const rubricId = scores.length ? (await rubricFor(taskId)).templateId : null;
  const latest = new Map<string, number | null>();
  for (const s of scores) if (!latest.has(s.submissionId)) latest.set(s.submissionId, (s.rubricTemplateId ?? null) === rubricId ? s.level : null);
  const session = task.session ?? task.recording?.session ?? null;
  return {
    task: { id: task.id, title: task.title, body: task.body, type: task.type, dueAt: task.dueAt?.toISOString() ?? null, session: session ? { id: session.id, title: session.title, startsAt: session.startsAt.toISOString() } : null },
    entries: visible.map<RosterEntry>((row) => ({
      id: row.id,
      studentName: row.student.fullName,
      status: parseStatus(row.status),
      outcome: parseOutcome(row.reviewOutcome),
      submittedAt: row.submittedAt.toISOString(),
      fileCount: row._count.attachments,
      score: latest.get(row.id) ?? null,
    })),
  };
}

/* ---------- Workflow ---------- */

export const ReviewAction = z.enum(["start", "complete", "revise", "reopen"]);
export type ReviewAction = z.infer<typeof ReviewAction>;

const NEXT: Record<ReviewAction, { from: readonly SubmissionStatus[]; status: SubmissionStatus; outcome: ReviewOutcome | null }> = {
  start: { from: ["SUBMITTED"], status: "IN_REVIEW", outcome: null },
  complete: { from: ["SUBMITTED", "IN_REVIEW", "REVIEWED", "RETURNED_FOR_REVISION"], status: "REVIEWED", outcome: "COMPLETE" },
  revise: { from: ["SUBMITTED", "IN_REVIEW", "REVIEWED", "RETURNED_FOR_REVISION"], status: "RETURNED_FOR_REVISION", outcome: "REVISE" },
  reopen: { from: ["REVIEWED", "RETURNED_FOR_REVISION"], status: "IN_REVIEW", outcome: null },
};

/** Move one submission along the workflow. Conditional on its current status, so a race cannot skip a step. */
export async function setReviewState(reviewer: Reviewer | null, submissionId: string, action: ReviewAction) {
  const { reviewer: r, ref } = await requireReview(reviewer, submissionId);
  const step = NEXT[action];
  const current = await prisma.lmsTaskSubmission.findUnique({ where: { id: ref.id }, select: { status: true } });
  const status = parseStatus(current?.status);
  if (!step.from.includes(status)) throw new ClassworkError(status === "RELEASED" ? "This feedback was already returned to the student." : "That step is not available right now.");
  const { count } = await prisma.lmsTaskSubmission.updateMany({
    where: { id: ref.id, OR: status === "SUBMITTED" ? [{ status: "SUBMITTED" }, { status: null }] : [{ status }] },
    data: { status: step.status, reviewOutcome: step.outcome, reviewedAt: action === "start" || action === "reopen" ? null : new Date(), reviewedByUserId: r.actorId },
  });
  if (!count) throw new ClassworkError("This submission changed. Refresh and try again.");
  return step.status;
}

/** Opening a submission in the workspace moves it to IN_REVIEW (only from SUBMITTED). */
export async function startReviewIfNew(reviewer: Reviewer | null, submissionId: string) {
  try {
    await setReviewState(reviewer, submissionId, "start");
  } catch {
    // Already in review or decided: nothing to do.
  }
}

/**
 * "Return to students": release every decided submission in `ids` the reviewer
 * may review. Feedback (non-private comments, annotations) becomes visible,
 * and each student gets ONE notification for the whole batch.
 */
export async function releaseSubmissions(reviewer: Reviewer | null, ids: string[], now = new Date()) {
  if (!reviewer) throw new ClassworkError("Sign in to return feedback.");
  const batch = randomUUID();
  const released: { id: string; studentId: string; taskId: string }[] = [];
  for (const id of [...new Set(ids)].filter(isId).slice(0, 500)) {
    const ref = await loadSubmissionRef(id);
    if (!ref || !(await canReviewSubmission(reviewer, ref))) continue;
    const { count } = await prisma.lmsTaskSubmission.updateMany({ where: { id, status: { in: [...READY_TO_RELEASE] } }, data: { status: "RELEASED", releasedAt: now } });
    if (!count) continue;
    await prisma.submissionComment.updateMany({ where: { submissionId: id, isPrivate: false, visibleAt: null }, data: { visibleAt: now } });
    await prisma.submissionAnnotation.updateMany({ where: { submissionId: id, visibleAt: null }, data: { visibleAt: now } });
    released.push(ref);
  }
  const byStudent = new Map<string, { taskId: string }[]>();
  for (const item of released) byStudent.set(item.studentId, [...(byStudent.get(item.studentId) ?? []), item]);
  for (const [studentId, items] of byStudent) {
    const titles = await prisma.lmsTask.findMany({ where: { id: { in: items.map((i) => i.taskId) } }, select: { title: true } });
    try {
      await prisma.lmsNotification.create({
        data: {
          userId: studentId,
          type: "FEEDBACK",
          title: items.length === 1 ? "Your teacher has returned your work" : `Your teacher has returned ${items.length} pieces of work`,
          body: `Feedback is ready on: ${titles.map((t) => t.title).join(", ")}.`,
          link: items.length === 1 ? `/classes/tasks/${encodeURIComponent(items[0].taskId)}` : "/today",
          dedupeKey: dedupeKey("FEEDBACK", batch, "-", studentId),
          emailState: "PENDING",
          emailAttempts: 0,
          emailLockedUntil: null,
          readAt: null,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }
  }
  return { released: released.length, notified: byStudent.size };
}

/* ---------- Comments ---------- */

const CommentInput = z.object({ body: z.string().trim().min(1).max(5000), isPrivate: z.boolean().default(false) });

export async function addComment(viewer: Viewer | null, submissionId: string, input: { body: unknown; isPrivate?: unknown }) {
  const ref = await loadSubmissionRef(submissionId);
  if (!viewer || !ref || !(await canViewSubmission(viewer, ref))) throw new ClassworkError("That submission is not available.");
  const parsed = CommentInput.safeParse({ body: input.body, isPrivate: input.isPrivate === true });
  if (!parsed.success) throw new ClassworkError("Write a comment of up to 5,000 characters.");
  const now = new Date();
  const status = parseStatus((await prisma.lmsTaskSubmission.findUnique({ where: { id: ref.id }, select: { status: true } }))?.status);
  if (viewer.kind === "student")
    return prisma.submissionComment.create({ data: { submissionId: ref.id, authorUserId: viewer.actorId, authorRole: "STUDENT", body: parsed.data.body, isPrivate: false, visibleAt: now }, select: { id: true } });
  // Staff feedback is seen once released; after release, straight away. A private note never.
  const visibleAt = parsed.data.isPrivate ? null : status === "RELEASED" ? now : null;
  return prisma.submissionComment.create({ data: { submissionId: ref.id, authorUserId: viewer.actorId, authorRole: roleOf(viewer), body: parsed.data.body, isPrivate: parsed.data.isPrivate, visibleAt }, select: { id: true } });
}

/* ---------- Voice notes (<= 60 s), stored in the private uploads bucket ---------- */

export const VOICE_NOTE_MAX_MS = 60_000;
export const VOICE_NOTE_MAX_BYTES = 2 * 1024 * 1024;

/** The container from the bytes themselves, never the browser's claim. */
export function sniffAudio(bytes: Uint8Array): { contentType: string; ext: string } | null {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { contentType: "audio/webm", ext: "webm" };
  if (bytes.length >= 4 && String.fromCharCode(...bytes.subarray(0, 4)) === "OggS") return { contentType: "audio/ogg", ext: "ogg" };
  if (bytes.length >= 8 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp") return { contentType: "audio/mp4", ext: "m4a" };
  return null;
}

export async function addVoiceNote(reviewer: Reviewer | null, submissionId: string, bytes: Uint8Array, durationMs: number) {
  const { reviewer: r, ref } = await requireReview(reviewer, submissionId);
  if (!bytes.length || bytes.length > VOICE_NOTE_MAX_BYTES) throw new ClassworkError("That recording is too large.");
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > VOICE_NOTE_MAX_MS + 1500) throw new ClassworkError("Voice notes can be up to 60 seconds.");
  const audio = sniffAudio(bytes);
  if (!audio) throw new ClassworkError("That recording format is not supported.");
  const key = `voice-notes/${ref.id}/${randomUUID()}.${audio.ext}`;
  await fileStore("attachment").put(key, bytes, audio.contentType);
  const status = parseStatus((await prisma.lmsTaskSubmission.findUnique({ where: { id: ref.id }, select: { status: true } }))?.status);
  return prisma.submissionComment.create({
    data: { submissionId: ref.id, authorUserId: r.actorId, authorRole: roleOf(r), body: null, isPrivate: false, audioKey: key, audioContentType: audio.contentType, audioDurationMs: Math.round(Math.min(durationMs, VOICE_NOTE_MAX_MS)), visibleAt: status === "RELEASED" ? new Date() : null },
    select: { id: true },
  });
}

/** A signed link to a voice note, after the same visibility rules as the thread. */
export async function voiceNoteUrl(signedIn: Viewer | null, commentId: string) {
  if (!isId(commentId)) return null;
  const comment = await prisma.submissionComment.findUnique({ where: { id: commentId } });
  if (!comment?.audioKey) return null;
  const ref = await loadSubmissionRef(comment.submissionId);
  const viewer = viewerOf(signedIn, ref);
  if (!viewer || !ref || !(await canViewSubmission(viewer, ref))) return null;
  if (viewer.kind === "student" && (comment.isPrivate || !comment.visibleAt || comment.visibleAt > new Date())) return null;
  return fileStore("attachment").sign({ key: comment.audioKey, contentType: comment.audioContentType, filename: "voice-note", inline: true, expiresIn: 600 });
}

/* ---------- Annotations (never written into the file) ---------- */

const unit = z.number().finite().min(0).max(1);
const AnnotationInput = z
  .object({
    fileId: z.string().regex(/^[A-Za-z0-9_-]{1,191}$/),
    page: z.number().int().min(1).max(2000),
    type: AnnotationType,
    x: unit,
    y: unit,
    w: unit.nullable().optional(),
    h: unit.nullable().optional(),
    path: z.array(z.tuple([unit, unit])).min(2).max(2000).nullable().optional(),
    body: z.string().trim().max(2000).nullable().optional(),
    color: z.enum(["gold", "teal", "rose"]).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === "pen" && !value.path) ctx.addIssue({ code: "custom", message: "A pen stroke needs a path." });
    if (value.type === "highlight" && (value.w == null || value.h == null)) ctx.addIssue({ code: "custom", message: "A highlight needs a size." });
    if ((value.type === "pin" || value.type === "text") && !value.body) ctx.addIssue({ code: "custom", message: "Write the comment for this pin." });
  });

export async function addAnnotation(reviewer: Reviewer | null, submissionId: string, input: unknown) {
  const { reviewer: r, ref } = await requireReview(reviewer, submissionId);
  const parsed = AnnotationInput.safeParse(input);
  if (!parsed.success) throw new ClassworkError(parsed.error.issues[0]?.message ?? "That mark could not be saved.");
  const a = parsed.data;
  // The file must be one of THIS submission's files.
  if (!(await prisma.lmsTaskAttachment.findFirst({ where: { id: a.fileId, submissionId: ref.id }, select: { id: true } }))) throw new ClassworkError("That file is not part of this submission.");
  const status = parseStatus((await prisma.lmsTaskSubmission.findUnique({ where: { id: ref.id }, select: { status: true } }))?.status);
  const row = await prisma.submissionAnnotation.create({
    data: {
      submissionId: ref.id,
      fileId: a.fileId,
      page: a.page,
      type: a.type,
      x: a.x,
      y: a.y,
      w: a.w ?? null,
      h: a.h ?? null,
      pathData: a.path ?? Prisma.JsonNull,
      body: a.body ?? null,
      color: a.color ?? null,
      authorUserId: r.actorId,
      visibleAt: status === "RELEASED" ? new Date() : null,
    },
  });
  return annotationView(row);
}

/** Remove a mark that has not reached the student yet. */
export async function deleteAnnotation(reviewer: Reviewer | null, annotationId: string) {
  if (!isId(annotationId)) throw new ClassworkError("That mark is not available.");
  const row = await prisma.submissionAnnotation.findUnique({ where: { id: annotationId }, select: { submissionId: true, visibleAt: true } });
  if (!row) throw new ClassworkError("That mark is not available.");
  await requireReview(reviewer, row.submissionId);
  if (row.visibleAt) throw new ClassworkError("This mark has already been returned to the student.");
  await prisma.submissionAnnotation.deleteMany({ where: { id: annotationId, visibleAt: null } });
}

/* ---------- Rubric scores ---------- */

export async function scoreSubmission(reviewer: Reviewer | null, submissionId: string, level: unknown) {
  const { reviewer: r, ref } = await requireReview(reviewer, submissionId);
  const rubric = await rubricFor(ref.taskId);
  if (typeof level !== "number" || !rubric.levels.some((l) => l.level === level)) throw new ClassworkError("Choose one of the rubric levels.");
  await prisma.rubricScore.create({ data: { submissionId: ref.id, rubricTemplateId: rubric.templateId, level, scoredByUserId: r.actorId } });
}

/* ---------- Comment bank ---------- */

export async function commentBank(reviewer: Reviewer | null) {
  if (!reviewer) return [];
  const own = await prisma.commentBankItem.findMany({ where: { archivedAt: null, OR: [{ ownerUserId: null }, { ownerUserId: reviewer.actorId }] }, orderBy: { createdAt: "desc" }, take: 40 });
  return [...own.map((item) => ({ id: item.id, body: item.body, own: item.ownerUserId === reviewer.actorId })), ...DEFAULT_COMMENT_BANK.map((body, i) => ({ id: `default-${i}`, body, own: false }))];
}

export async function saveToBank(reviewer: Reviewer | null, body: unknown) {
  if (!reviewer) throw new ClassworkError("Sign in to save comments.");
  const parsed = z.string().trim().min(1).max(500).safeParse(body);
  if (!parsed.success) throw new ClassworkError("A quick comment can be up to 500 characters.");
  return prisma.commentBankItem.create({ data: { ownerUserId: reviewer.actorId, body: parsed.data }, select: { id: true } });
}

export async function removeFromBank(reviewer: Reviewer | null, id: string) {
  if (!reviewer || !isId(id)) return;
  await prisma.commentBankItem.updateMany({ where: { id, ownerUserId: reviewer.actorId, archivedAt: null }, data: { archivedAt: new Date() } });
}

export { UNREVIEWED };
