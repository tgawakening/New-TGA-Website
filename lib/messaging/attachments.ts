import "server-only";
import { prisma } from "@/lib/prisma";
import { copyPrivateObject, deleteObject, DOCUMENT_URL_SECONDS, headObject, newObjectKey, presignDownload, presignSizedUpload, safeFilename, spacesConfigured, uploadProblem } from "@/lib/sirah/spaces";
import { authorizeDirect, type MessagingActor } from "./access";
import { MessagingError } from "./messages";

const MAX_SIZE = 20 * 1024 * 1024;
const UPLOAD_LIFETIME = 15 * 60_000;
const READY_LIFETIME = 24 * 60 * 60_000;

export async function createAttachmentUpload(actor: MessagingActor, input: { conversationId: string; filename: string; contentType: string; size: number }) {
  if (!await authorizeDirect(actor, input.conversationId)) throw new MessagingError("Conversation not found.", 404);
  if (!spacesConfigured()) throw new MessagingError("File storage is unavailable.", 503);
  const type = input.contentType.toLowerCase();
  const problem = uploadProblem("PDF", type, input.size);
  if (problem || input.size > MAX_SIZE || !Number.isSafeInteger(input.size)) throw new MessagingError(problem || "File exceeds the 20 MB limit.", 400);
  const key = newObjectKey(input.filename);
  const expiresAt = new Date(Date.now() + UPLOAD_LIFETIME);
  const uploadUrl = await presignSizedUpload(key, type, input.size);
  const attachment = await prisma.messageAttachment.create({ data: { uploaderPrincipalId: actor.principalId, storageKey: key, filename: safeFilename(input.filename), contentType: type, sizeBytes: BigInt(input.size), state: "UPLOADING", expiresAt } });
  return { id: attachment.id, uploadUrl, expiresAt };
}

export async function completeAttachment(actor: MessagingActor, id: string) {
  const file = await prisma.messageAttachment.findFirst({ where: { id, uploaderPrincipalId: actor.principalId, state: "UPLOADING", expiresAt: { gt: new Date() } } });
  if (!file) throw new MessagingError("Upload not found or expired.", 404);
  const claimed = await prisma.messageAttachment.updateMany({ where: { id, uploaderPrincipalId: actor.principalId, state: "UPLOADING", expiresAt: { gt: new Date() } }, data: { state: "VERIFYING" } });
  if (!claimed.count) throw new MessagingError("Upload is already being verified.", 409);
  let sealedKey: string | null = null;
  try {
    const stored = await headObject(file.storageKey);
    if (!stored || stored.size !== Number(file.sizeBytes) || (stored.contentType || "").toLowerCase() !== file.contentType || uploadProblem("PDF", file.contentType, stored.size) || stored.size > MAX_SIZE) throw new MessagingError("Uploaded file does not match the requested type and size.", 400);
    sealedKey = newObjectKey(file.filename);
    await copyPrivateObject(file.storageKey, sealedKey);
    const sealed = await headObject(sealedKey);
    if (!sealed || sealed.size !== stored.size || (sealed.contentType || "").toLowerCase() !== file.contentType) throw new MessagingError("File verification failed.", 400);
    await prisma.messageAttachment.update({ where: { id }, data: { storageKey: sealedKey, state: "READY", expiresAt: new Date(Date.now() + READY_LIFETIME) } });
    await deleteObject(file.storageKey).catch(() => {});
    return { id, filename: file.filename, contentType: file.contentType, sizeBytes: file.sizeBytes.toString() };
  } catch (error) {
    if (sealedKey) await deleteObject(sealedKey).catch(() => {});
    await prisma.messageAttachment.updateMany({ where: { id, state: "VERIFYING" }, data: { state: "UPLOADING" } });
    throw error;
  }
}

export async function attachmentDownload(actor: MessagingActor, id: string) {
  const file = await prisma.messageAttachment.findUnique({ where: { id }, include: { message: { select: { conversationId: true, deletedAt: true } } } });
  if (!file || file.state !== "ATTACHED" || !file.message || file.message.deletedAt || !await authorizeDirect(actor, file.message.conversationId)) throw new MessagingError("File not found.", 404);
  return presignDownload({ key: file.storageKey, contentType: file.contentType, filename: file.filename, expiresIn: DOCUMENT_URL_SECONDS });
}
