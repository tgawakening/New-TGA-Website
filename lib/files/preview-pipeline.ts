import "server-only";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { fileKind } from "./file-kind";
import { ConverterFailed, ConverterNotConfigured, convertToPdf, gotenbergConfigured } from "./gotenberg";
import { parsePreviewStatus, type PreviewFailure } from "./preview-status";
import { derivedPdfKey, resourceFile, RESOURCE_FILE_SELECT, thumbnailKeyFor } from "./resource-file";
import { fileStore, FileStorageNotConfigured, type BucketName } from "./storage";
import { imageThumbnail, pdfThumbnail } from "./thumbnail";

/* In-app preview pipeline for resource files (LmsResource).
 *
 *   enqueuePreview(id)   PENDING now; the work runs after the response.
 *   processPreview(id)   claim -> read -> convert / thumbnail -> READY | FAILED
 *   sweepPreviews()      the scheduled safety net: stale PENDING rows (a run
 *                        that crashed) and files that never had a preview.
 *   retryPreview(id)     staff: FAILED (or READY) -> PENDING, then process.
 *
 * Idempotent and safe to retry: derived objects have fixed keys per resource
 * (derived/{id}.pdf, thumbnails/{id}.png), so a rerun overwrites rather than
 * duplicates, and every write is conditional on still holding the lease. */

export const PREVIEW_LEASE_MS = 10 * 60 * 1000;
/** Matches the upload limit for resource attachments. */
export const MAX_PREVIEW_SOURCE_BYTES = 50 * 1024 * 1024;

const MEDIA_ONLY: ReadonlySet<string> = new Set(["video", "audio"]);

export type ProcessResult = "ready" | "failed" | "skipped";

/** Set PENDING for a resource that has a file. Clears the lease and any old error. */
export async function markPreviewPending(id: string) {
  const { count } = await prisma.lmsResource.updateMany({
    where: { id, OR: [{ fileKey: { not: null } }, { kind: "FILE", storageKey: { not: null } }] },
    data: { previewStatus: "PENDING", previewError: null, previewUpdatedAt: null },
  });
  return count > 0;
}

/** Runs `work` after the response (or detached outside a request scope, e.g. a script). */
function later(work: () => Promise<unknown>) {
  const run = async () => {
    try {
      await work();
    } catch (error) {
      console.error("[file-preview] background run failed", error instanceof Error ? error.name : "error");
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}

/** Call right after a resource with a file is created. Never blocks or fails the caller. */
export async function enqueuePreview(id: string) {
  try {
    if (await markPreviewPending(id)) later(() => processPreview(id));
  } catch (error) {
    // The scheduled sweep picks up anything that was not marked here.
    console.error("[file-preview] enqueue failed", error instanceof Error ? error.name : "error");
  }
}

async function claim(id: string, now: Date) {
  const { count } = await prisma.lmsResource.updateMany({
    where: { id, previewStatus: "PENDING", OR: [{ previewUpdatedAt: null }, { previewUpdatedAt: { lt: new Date(now.getTime() - PREVIEW_LEASE_MS) } }] },
    data: { previewUpdatedAt: now },
  });
  return count > 0;
}

type Outcome =
  | { status: "READY"; previewKey: string | null; thumbnailKey: string | null; pageCount: number | null }
  | { status: "FAILED"; error: PreviewFailure };

async function build(id: string): Promise<Outcome> {
  const row = await prisma.lmsResource.findUnique({ where: { id }, select: RESOURCE_FILE_SELECT });
  const file = row ? resourceFile(row) : null;
  if (!row || !file) return { status: "FAILED", error: "no-file" };
  const kind = fileKind(file.contentType, file.filename);

  // Audio and video play from the original over range requests: nothing to make.
  if (MEDIA_ONLY.has(kind)) return { status: "READY", previewKey: null, thumbnailKey: null, pageCount: null };
  if (kind === "other") return { status: "FAILED", error: "unsupported-type" };
  if (file.size !== null && file.size > MAX_PREVIEW_SOURCE_BYTES) return { status: "FAILED", error: "too-large" };
  if (kind === "office" && !gotenbergConfigured()) return { status: "FAILED", error: "converter-not-configured" };

  const store = fileStore(file.bucket);
  const source = await store.get(file.key);
  if (source.length > MAX_PREVIEW_SOURCE_BYTES) return { status: "FAILED", error: "too-large" };

  if (kind === "image") {
    const png = await imageThumbnail(source);
    if (png) await store.put(thumbnailKeyFor(id), png, "image/png");
    return { status: "READY", previewKey: null, thumbnailKey: png ? thumbnailKeyFor(id) : null, pageCount: null };
  }

  let pdf = source;
  let previewKey: string | null = null;
  if (kind === "office") {
    const extension = file.filename.split(".").pop()?.toLowerCase() ?? "";
    pdf = await convertToPdf(source, extension);
    previewKey = derivedPdfKey(id);
    await store.put(previewKey, pdf, "application/pdf");
  }
  const { pageCount, png } = await pdfThumbnail(pdf);
  if (png) await store.put(thumbnailKeyFor(id), png, "image/png");
  return { status: "READY", previewKey, thumbnailKey: png ? thumbnailKeyFor(id) : null, pageCount };
}

function failureCode(error: unknown): PreviewFailure {
  if (error instanceof ConverterFailed) return error.code;
  if (error instanceof ConverterNotConfigured) return "converter-not-configured";
  if (error instanceof FileStorageNotConfigured) return "storage-failed";
  const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
  if (status) return "storage-failed";
  return "unexpected";
}

/** Process one PENDING resource. Returns "skipped" when another run holds it or it is not PENDING. */
export async function processPreview(id: string, now = new Date()): Promise<ProcessResult> {
  if (!(await claim(id, now))) return "skipped";
  let outcome: Outcome;
  try {
    outcome = await build(id);
  } catch (error) {
    console.error("[file-preview] conversion failed", error instanceof Error ? error.name : "error");
    outcome = { status: "FAILED", error: failureCode(error) };
  }
  // Only the run that still holds the lease may record a result.
  const data =
    outcome.status === "READY"
      ? { previewStatus: "READY", previewKey: outcome.previewKey, thumbnailKey: outcome.thumbnailKey, pageCount: outcome.pageCount, previewError: null }
      : { previewStatus: "FAILED", previewError: outcome.error };
  const { count } = await prisma.lmsResource.updateMany({ where: { id, previewUpdatedAt: now }, data });
  if (!count) return "skipped";
  return outcome.status === "READY" ? "ready" : "failed";
}

/** Staff "retry preview": re-queues a FAILED (or READY) preview and runs it after the response. */
export async function retryPreview(id: string) {
  const row = await prisma.lmsResource.findUnique({ where: { id }, select: { previewStatus: true } });
  if (!row) return false;
  if (parsePreviewStatus(row.previewStatus) === "PENDING") return true;
  if (!(await markPreviewPending(id))) return false;
  later(() => processPreview(id));
  return true;
}

/** The scheduled safety net. Marks never-processed files PENDING, then processes
 * up to `limit` PENDING rows whose lease is free or stale, one at a time. */
export async function sweepPreviews(options: { limit?: number; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 20);
  const fresh = await prisma.lmsResource.updateMany({
    where: { previewStatus: null, OR: [{ fileKey: { not: null } }, { kind: "FILE", storageKey: { not: null } }] },
    data: { previewStatus: "PENDING", previewUpdatedAt: null },
  });
  const due = await prisma.lmsResource.findMany({
    where: { previewStatus: "PENDING", OR: [{ previewUpdatedAt: null }, { previewUpdatedAt: { lt: new Date(now.getTime() - PREVIEW_LEASE_MS) } }] },
    select: { id: true },
    take: limit,
    orderBy: { createdAt: "asc" },
  });
  const results = { queued: fresh.count, ready: 0, failed: 0, skipped: 0 };
  for (const { id } of due) results[await processPreview(id, new Date())] += 1;
  return results;
}

/** Remove a deleted resource's derived objects, best effort (the row is already gone). */
export async function removePreviewObjects(id: string, bucket: BucketName | null) {
  if (!bucket) return;
  try {
    const store = fileStore(bucket);
    await Promise.allSettled([store.delete(derivedPdfKey(id)), store.delete(thumbnailKeyFor(id))]);
  } catch {
    // Storage not configured: there is nothing to remove.
  }
}

/** Which bucket a removed resource's file (and so its derived objects) lived in. */
export const removedBucket = (removed: { storageKey: string | null; fileKey: string | null } | null): BucketName | null =>
  removed?.fileKey ? "attachment" : removed?.storageKey ? "stored" : null;
