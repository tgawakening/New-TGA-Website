import "server-only";
import { prisma } from "@/lib/prisma";
import { copyPrivateObject, deleteObject, headObject, newObjectKey, presignSizedUpload, safeFilename, spacesConfigured, uploadProblem } from "@/lib/sirah/spaces";
import { buildPreviewPayload, PREVIEW_URL_SECONDS } from "@/lib/files/preview-payload";
import { parsePreviewStatus } from "@/lib/files/preview-status";
import { fileStore } from "@/lib/files/storage";
import { retryTargetPreview } from "@/lib/files/preview-pipeline";
import { authorizeConversation, MajlisError, requireMember, type MajlisActor } from "./access";
import { mayModerate, mayPost } from "./rules";

/* Files shared in the Majlis. The same flow as Phase 1 message attachments
 * (presigned upload, then a server-side check of size and type, then a sealed
 * copy), gated by the Majlis policy instead. Shown in the shared viewer
 * through the "message-file" preview target. Every read runs
 * authorizeConversation BEFORE anything is signed. */

const MAX_SIZE = 20 * 1024 * 1024;
const UPLOAD_LIFETIME = 15 * 60_000;
const READY_LIFETIME = 24 * 60 * 60_000;

export async function createUpload(actor: MajlisActor, input: { conversationId: string; filename: string; contentType: string; size: number }) {
  const g = await authorizeConversation(actor, input.conversationId);
  if (!g) throw new MajlisError("This conversation is not available.", 404);
  const check = mayPost(actor, g.facts, { blocked: g.blocked, lastPostAt: null, now: new Date() });
  if (!check.ok) throw new MajlisError(check.reason, 403);
  if (!spacesConfigured()) throw new MajlisError("File sharing is unavailable right now.", 503);
  const type = input.contentType.toLowerCase();
  const problem = uploadProblem("PDF", type, input.size);
  if (problem || !Number.isSafeInteger(input.size) || input.size > MAX_SIZE) throw new MajlisError(problem || "Files can be up to 20 MB.");
  const key = newObjectKey(input.filename);
  const uploadUrl = await presignSizedUpload(key, type, input.size);
  const row = await prisma.messageAttachment.create({ data: { uploaderPrincipalId: actor.principalId, storageKey: key, filename: safeFilename(input.filename), contentType: type, sizeBytes: BigInt(input.size), state: "UPLOADING", expiresAt: new Date(Date.now() + UPLOAD_LIFETIME) } });
  return { id: row.id, uploadUrl };
}

export async function completeUpload(actor: MajlisActor, id: string) {
  const now = new Date();
  const file = await prisma.messageAttachment.findFirst({ where: { id, uploaderPrincipalId: actor.principalId, state: "UPLOADING", expiresAt: { gt: now } } });
  if (!file) throw new MajlisError("That upload has expired. Try again.", 404);
  const claimed = await prisma.messageAttachment.updateMany({ where: { id, uploaderPrincipalId: actor.principalId, state: "UPLOADING" }, data: { state: "VERIFYING" } });
  if (!claimed.count) throw new MajlisError("That upload is already being checked.", 409);
  let sealedKey: string | null = null;
  try {
    const stored = await headObject(file.storageKey);
    if (!stored || stored.size !== Number(file.sizeBytes) || (stored.contentType || "").toLowerCase() !== file.contentType || uploadProblem("PDF", file.contentType, stored.size) || stored.size > MAX_SIZE)
      throw new MajlisError("The file did not match what was expected. Try again.");
    sealedKey = newObjectKey(file.filename);
    await copyPrivateObject(file.storageKey, sealedKey);
    await prisma.messageAttachment.update({ where: { id }, data: { storageKey: sealedKey, state: "READY", expiresAt: new Date(Date.now() + READY_LIFETIME) } });
    await deleteObject(file.storageKey).catch(() => {});
    return { id, filename: file.filename, contentType: file.contentType, sizeBytes: Number(file.sizeBytes) };
  } catch (error) {
    if (sealedKey) await deleteObject(sealedKey).catch(() => {});
    await prisma.messageAttachment.updateMany({ where: { id, state: "VERIFYING" }, data: { state: "UPLOADING" } });
    throw error;
  }
}

/** The policy gate for one shared file: its message is visible to the actor. */
async function access(fileId: string) {
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(fileId)) return null;
  const actor = await requireMember();
  if (!actor) return null;
  const file = await prisma.messageAttachment.findUnique({ where: { id: fileId }, include: { message: { select: { conversationId: true, deletedAt: true, removedAt: true } } } });
  if (!file || file.state !== "ATTACHED" || !file.message) return null;
  // Removed or deleted messages keep their files away from members.
  if ((file.message.deletedAt || file.message.removedAt) && !mayModerate(actor)) return null;
  if (!(await authorizeConversation(actor, file.message.conversationId))) return null;
  return { file, actor };
}

export async function messageFilePayload(fileId: string) {
  const allowed = await access(fileId);
  if (!allowed) return null;
  const { file, actor } = allowed;
  return buildPreviewPayload({
    target: "message-file",
    id: file.id,
    title: file.filename,
    file: { bucket: "stored", key: file.storageKey, contentType: file.contentType, filename: file.filename, size: Number(file.sizeBytes) },
    state: file,
    allowDownload: true,
    canRetry: mayModerate(actor) || file.uploaderPrincipalId === actor.principalId,
  });
}

export async function messageFileThumbnail(fileId: string) {
  const allowed = await access(fileId);
  if (!allowed?.file.thumbnailKey || parsePreviewStatus(allowed.file.previewStatus) !== "READY") return null;
  return fileStore("stored").sign({ key: allowed.file.thumbnailKey, contentType: "image/png", filename: "thumbnail.png", inline: true, expiresIn: PREVIEW_URL_SECONDS });
}

export async function retryMessageFile(fileId: string) {
  const allowed = await access(fileId);
  if (!allowed || !(mayModerate(allowed.actor) || allowed.file.uploaderPrincipalId === allowed.actor.principalId)) return false;
  return retryTargetPreview("message-file", fileId);
}
