import "server-only";
import { prisma } from "@/lib/prisma";
import { appMarkFonts, MarkedCopyError, renderMarkedCopy } from "@/lib/files/annotated-pdf";
import { fileKind } from "@/lib/files/file-kind";
import { parsePreviewStatus } from "@/lib/files/preview-status";
import { fileStore } from "@/lib/files/storage";
import { canViewSubmission, isId, loadSubmissionRef, viewerOf, type Viewer } from "./policy";
import { loadSubmission, rubricById } from "./review";

/* "Download marked copy": a submitted file with its review marks flattened on.
 *
 * Access: canViewSubmission runs FIRST (the submission's reviewers, or the
 * student who owns it); nothing is read from storage before it passes. The
 * marks come from loadSubmission for that same viewer, so a student's copy
 * holds only feedback that has been released to them, exactly as on screen.
 * The copy is made in memory on each request: the original stored file is
 * only ever read, and nothing new is stored. */

export const MARKED_COPY_MAX_BYTES = 50 * 1024 * 1024;

export type MarkedCopyResult = { ok: true; bytes: Uint8Array; filename: string } | { ok: false; status: 404 | 413 | 422; error: string };

const NOT_FOUND: MarkedCopyResult = { ok: false, status: 404, error: "That file is not available." };

export function markedFilename(filename: string) {
  const stem = filename.replace(/\.[A-Za-z0-9]{1,8}$/, "").trim() || "submission";
  return `${stem} (marked).pdf`;
}

export async function markedCopy(signedIn: Viewer | null, fileId: string, now = new Date()): Promise<MarkedCopyResult> {
  if (!signedIn || !isId(fileId)) return NOT_FOUND;
  const file = await prisma.lmsTaskAttachment.findUnique({ where: { id: fileId } });
  if (!file) return NOT_FOUND;
  const ref = await loadSubmissionRef(file.submissionId);
  const viewer = viewerOf(signedIn, ref);
  if (!(await canViewSubmission(viewer, ref))) return NOT_FOUND;
  const submission = await loadSubmission(viewer, file.submissionId);
  if (!submission) return NOT_FOUND;

  const kind = fileKind(file.contentType, file.filename);
  const converted = kind === "office" && parsePreviewStatus(file.previewStatus) === "READY" && file.previewKey;
  if (kind !== "pdf" && kind !== "image" && !converted) return { ok: false, status: 422, error: "A marked copy can be made for PDFs, photos and documents that have finished converting." };
  if (file.sizeBytes > MARKED_COPY_MAX_BYTES) return { ok: false, status: 413, error: "This file is too large to make a marked copy." };

  const store = fileStore("attachment");
  const bytes = await store.get(converted ? file.previewKey! : file.storageKey);
  if (bytes.length > MARKED_COPY_MAX_BYTES) return { ok: false, status: 413, error: "This file is too large to make a marked copy." };

  const task = await prisma.lmsTask.findUnique({ where: { id: submission.taskId }, select: { title: true } });
  let rubric: string | null = null;
  if (submission.score != null) {
    const scale = await rubricById(submission.scoreRubricId);
    const level = scale.levels.find((l) => l.level === submission.score);
    if (level) rubric = `${level.label} (level ${level.level} of ${scale.levels.length}, ${scale.name})`;
  }

  try {
    const pdf = await renderMarkedCopy({
      source: { kind: kind === "image" ? "image" : "pdf", bytes },
      annotations: submission.annotations.filter((a) => a.fileId === file.id),
      summary: { task: task?.title ?? "Task", student: submission.student.name, filename: file.filename, rubric, generatedAt: now },
      fonts: await appMarkFonts(),
    });
    return { ok: true, bytes: pdf, filename: markedFilename(file.filename) };
  } catch (error) {
    if (error instanceof MarkedCopyError) return { ok: false, status: 422, error: error.message };
    throw error;
  }
}
