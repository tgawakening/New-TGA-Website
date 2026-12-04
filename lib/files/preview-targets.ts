import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { derivedPdfKey, resourceFile, RESOURCE_FILE_SELECT, thumbnailKeyFor, type ResourceFile } from "./resource-file";

/* The rows the Phase 2 preview pipeline serves. Each target says where its
 * file lives and where its derived objects go; the pipeline itself is the
 * same for all of them (lib/files/preview-pipeline).
 *   resource   LmsResource (Resources & notices, Phase 2)
 *   task-file  LmsTaskAttachment (a student's submitted file, Phase 3)
 *   message-file  MessageAttachment (a file shared in the Majlis, Phase 5)
 *   note-file  ClassNoteFile (a file in a student's own class notes)
 * Derived keys never collide across targets: resource keys are unchanged from
 * Phase 2, task and message files are prefixed. */

export type PreviewTarget = "resource" | "task-file" | "message-file" | "note-file";
export const PREVIEW_TARGETS: readonly PreviewTarget[] = ["resource", "task-file", "message-file", "note-file"];

export type PreviewState = {
  previewKey: string | null;
  previewStatus: string | null;
  thumbnailKey: string | null;
  pageCount: number | null;
  previewError: string | null;
  previewUpdatedAt: Date | null;
};

type PreviewWrite = Partial<{ previewKey: string | null; previewStatus: string | null; thumbnailKey: string | null; pageCount: number | null; previewError: string | null; previewUpdatedAt: Date | null }>;

type Adapter = {
  derivedKey: (id: string) => string;
  thumbnailKey: (id: string) => string;
  /** The stored file, or null when the row has none. */
  file: (id: string) => Promise<ResourceFile | null>;
  /** updateMany limited to rows that hold a file. */
  update: (where: { id?: string; previewStatus?: string | null; previewUpdatedAt?: Date | null; leaseFree?: Date }, data: PreviewWrite) => Promise<number>;
  status: (id: string) => Promise<string | null | undefined>;
  due: (now: Date, limit: number) => Promise<string[]>;
};

const TASK_FILE_SELECT = { id: true, storageKey: true, filename: true, contentType: true, sizeBytes: true } as const;

function leaseWhere(free?: Date) {
  return free ? { OR: [{ previewUpdatedAt: null }, { previewUpdatedAt: { lt: free } }] } : {};
}

const resource: Adapter = {
  derivedKey: derivedPdfKey,
  thumbnailKey: thumbnailKeyFor,
  async file(id) {
    const row = await prisma.lmsResource.findUnique({ where: { id }, select: RESOURCE_FILE_SELECT });
    return row ? resourceFile(row) : null;
  },
  async update({ id, previewStatus, previewUpdatedAt, leaseFree }, data) {
    const where: Prisma.LmsResourceWhereInput = {
      ...(id ? { id } : {}),
      ...(previewStatus !== undefined ? { previewStatus } : {}),
      ...(previewUpdatedAt !== undefined ? { previewUpdatedAt } : {}),
      AND: [{ OR: [{ fileKey: { not: null } }, { kind: "FILE", storageKey: { not: null } }] }, leaseWhere(leaseFree)],
    };
    return (await prisma.lmsResource.updateMany({ where, data })).count;
  },
  async status(id) {
    return (await prisma.lmsResource.findUnique({ where: { id }, select: { previewStatus: true } }))?.previewStatus;
  },
  async due(now, limit) {
    const rows = await prisma.lmsResource.findMany({ where: { previewStatus: "PENDING", ...leaseWhere(now) }, select: { id: true }, take: limit, orderBy: { createdAt: "asc" } });
    return rows.map((row) => row.id);
  },
};

const taskFile: Adapter = {
  derivedKey: (id) => `derived/task-file-${id}.pdf`,
  thumbnailKey: (id) => `thumbnails/task-file-${id}.png`,
  async file(id) {
    const row = await prisma.lmsTaskAttachment.findUnique({ where: { id }, select: TASK_FILE_SELECT });
    // Task uploads live in the direct-upload bucket (lib/sirah/direct-upload).
    return row ? { bucket: "attachment", key: row.storageKey, contentType: row.contentType, filename: row.filename, size: row.sizeBytes } : null;
  },
  async update({ id, previewStatus, previewUpdatedAt, leaseFree }, data) {
    const where: Prisma.LmsTaskAttachmentWhereInput = {
      ...(id ? { id } : {}),
      ...(previewStatus !== undefined ? { previewStatus } : {}),
      ...(previewUpdatedAt !== undefined ? { previewUpdatedAt } : {}),
      ...leaseWhere(leaseFree),
    };
    return (await prisma.lmsTaskAttachment.updateMany({ where, data })).count;
  },
  async status(id) {
    return (await prisma.lmsTaskAttachment.findUnique({ where: { id }, select: { previewStatus: true } }))?.previewStatus;
  },
  async due(now, limit) {
    const rows = await prisma.lmsTaskAttachment.findMany({ where: { previewStatus: "PENDING", ...leaseWhere(now) }, select: { id: true }, take: limit, orderBy: { createdAt: "asc" } });
    return rows.map((row) => row.id);
  },
};

/** Only Majlis files: Phase 1 staff-student attachments are left exactly as they were. */
const MAJLIS_FILE = { state: "ATTACHED", message: { conversation: { contextType: "MAJLIS" } } } satisfies Prisma.MessageAttachmentWhereInput;

const messageFile: Adapter = {
  derivedKey: (id) => `derived/message-file-${id}.pdf`,
  thumbnailKey: (id) => `thumbnails/message-file-${id}.png`,
  async file(id) {
    // Message files live in the classroom bucket (lib/sirah/spaces), once attached to a message.
    const row = await prisma.messageAttachment.findUnique({ where: { id }, select: { ...TASK_FILE_SELECT, state: true } });
    return row && row.state === "ATTACHED" ? { bucket: "stored", key: row.storageKey, contentType: row.contentType, filename: row.filename, size: Number(row.sizeBytes) } : null;
  },
  async update({ id, previewStatus, previewUpdatedAt, leaseFree }, data) {
    const where: Prisma.MessageAttachmentWhereInput = {
      ...(id ? { id } : {}),
      ...(previewStatus !== undefined ? { previewStatus } : {}),
      ...(previewUpdatedAt !== undefined ? { previewUpdatedAt } : {}),
      ...MAJLIS_FILE,
      ...leaseWhere(leaseFree),
    };
    return (await prisma.messageAttachment.updateMany({ where, data })).count;
  },
  async status(id) {
    return (await prisma.messageAttachment.findUnique({ where: { id }, select: { previewStatus: true } }))?.previewStatus;
  },
  async due(now, limit) {
    const rows = await prisma.messageAttachment.findMany({ where: { previewStatus: "PENDING", ...MAJLIS_FILE, ...leaseWhere(now) }, select: { id: true }, take: limit, orderBy: { createdAt: "asc" } });
    return rows.map((row) => row.id);
  },
};

const noteFile: Adapter = {
  derivedKey: (id) => `derived/note-file-${id}.pdf`,
  thumbnailKey: (id) => `thumbnails/note-file-${id}.png`,
  async file(id) {
    const row = await prisma.classNoteFile.findUnique({ where: { id }, select: { fileKey: true, fileName: true, contentType: true, sizeBytes: true } });
    // Note uploads live in the direct-upload bucket, like task files.
    return row ? { bucket: "attachment", key: row.fileKey, contentType: row.contentType, filename: row.fileName, size: row.sizeBytes } : null;
  },
  async update({ id, previewStatus, previewUpdatedAt, leaseFree }, data) {
    const where: Prisma.ClassNoteFileWhereInput = {
      ...(id ? { id } : {}),
      ...(previewStatus !== undefined ? { previewStatus } : {}),
      ...(previewUpdatedAt !== undefined ? { previewUpdatedAt } : {}),
      ...leaseWhere(leaseFree),
    };
    return (await prisma.classNoteFile.updateMany({ where, data })).count;
  },
  async status(id) {
    return (await prisma.classNoteFile.findUnique({ where: { id }, select: { previewStatus: true } }))?.previewStatus;
  },
  async due(now, limit) {
    const rows = await prisma.classNoteFile.findMany({ where: { previewStatus: "PENDING", ...leaseWhere(now) }, select: { id: true }, take: limit, orderBy: { createdAt: "asc" } });
    return rows.map((row) => row.id);
  },
};

export const previewTargets: Record<PreviewTarget, Adapter> = { resource, "task-file": taskFile, "message-file": messageFile, "note-file": noteFile };
