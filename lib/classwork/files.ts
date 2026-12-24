import "server-only";
import { prisma } from "@/lib/prisma";
import { buildPreviewPayload, PREVIEW_URL_SECONDS } from "@/lib/files/preview-payload";
import { parsePreviewStatus } from "@/lib/files/preview-status";
import { fileStore } from "@/lib/files/storage";
import { canReviewSubmission, canViewSubmission, currentViewer, isId, loadSubmissionRef, viewerOf } from "./policy";

/* A submitted file (LmsTaskAttachment) for the viewer. canViewSubmission runs
 * FIRST; nothing is read beyond the ids, and nothing is signed, before it. */

async function access(fileId: string) {
  if (!isId(fileId)) return null;
  const file = await prisma.lmsTaskAttachment.findUnique({ where: { id: fileId } });
  if (!file) return null;
  const [signedIn, ref] = await Promise.all([currentViewer(), loadSubmissionRef(file.submissionId)]);
  const viewer = viewerOf(signedIn, ref);
  if (!(await canViewSubmission(viewer, ref))) return null;
  return { file, reviewer: viewer?.kind !== "student" && (await canReviewSubmission(viewer, ref)) };
}

export async function submissionFilePayload(fileId: string) {
  const allowed = await access(fileId);
  if (!allowed) return null;
  const { file, reviewer } = allowed;
  return buildPreviewPayload({
    target: "task-file",
    id: file.id,
    title: file.filename,
    file: { bucket: "attachment", key: file.storageKey, contentType: file.contentType, filename: file.filename, size: file.sizeBytes },
    state: file,
    // The student owns the work; their reviewers may always download it.
    allowDownload: true,
    canRetry: reviewer,
  });
}

export async function submissionThumbnailUrl(fileId: string) {
  const allowed = await access(fileId);
  if (!allowed?.file.thumbnailKey || parsePreviewStatus(allowed.file.previewStatus) !== "READY") return null;
  return fileStore("attachment").sign({ key: allowed.file.thumbnailKey, contentType: "image/png", filename: "thumbnail.png", inline: true, expiresIn: PREVIEW_URL_SECONDS });
}

/** Reviewer-only retry for a submitted file's failed preview. */
export async function submissionFileReviewer(fileId: string) {
  const allowed = await access(fileId);
  return Boolean(allowed?.reviewer);
}
