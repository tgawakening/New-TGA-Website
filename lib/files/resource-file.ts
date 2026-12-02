import type { BucketName } from "./storage";

/* Which file a resource holds. The rule mirrors resolveResourceFile in
 * lib/lms/content.ts: a direct-upload attachment (fileKey) wins; otherwise a
 * FILE-kind resource's classroom object (storageKey). Links have no file. */

export type ResourceFileRow = {
  id: string;
  kind: "FILE" | "LINK";
  storageKey: string | null;
  contentType: string | null;
  originalFilename: string | null;
  sizeBytes: bigint | number | null;
  fileKey: string | null;
  fileName: string | null;
  fileContentType: string | null;
  fileSize: bigint | number | null;
};

export type ResourceFile = {
  bucket: BucketName;
  key: string;
  contentType: string | null;
  filename: string;
  size: number | null;
};

export function resourceFile(row: ResourceFileRow): ResourceFile | null {
  if (row.fileKey)
    return {
      bucket: "attachment",
      key: row.fileKey,
      contentType: row.fileContentType,
      filename: row.fileName || row.fileKey.split("/").pop() || "file",
      size: row.fileSize === null ? null : Number(row.fileSize),
    };
  if (row.kind === "FILE" && row.storageKey)
    return {
      bucket: "stored",
      key: row.storageKey,
      contentType: row.contentType,
      filename: row.originalFilename || row.storageKey.split("/").pop() || "file",
      size: row.sizeBytes === null ? null : Number(row.sizeBytes),
    };
  return null;
}

/** Derived objects: fixed keys per resource, so a retry overwrites, never duplicates. */
export const derivedPdfKey = (id: string) => `derived/${id}.pdf`;
export const thumbnailKeyFor = (id: string) => `thumbnails/${id}.png`;

/** Columns the pipeline and routes read. */
export const RESOURCE_FILE_SELECT = {
  id: true,
  kind: true,
  title: true,
  storageKey: true,
  contentType: true,
  originalFilename: true,
  sizeBytes: true,
  fileKey: true,
  fileName: true,
  fileContentType: true,
  fileSize: true,
  previewKey: true,
  previewStatus: true,
  thumbnailKey: true,
  pageCount: true,
  previewError: true,
  previewUpdatedAt: true,
  downloadsAllowed: true,
  sessionId: true,
  cohortId: true,
} as const;
