import "server-only";
import { after } from "next/server";
import { fileKind } from "./file-kind";
import { ConverterFailed, ConverterNotConfigured, convertToPdf, gotenbergConfigured } from "./gotenberg";
import { parsePreviewStatus, type PreviewFailure } from "./preview-status";
import { fileStore, FileStorageNotConfigured, type BucketName } from "./storage";
import { imageThumbnail, pdfThumbnail } from "./thumbnail";
import { PREVIEW_TARGETS, previewTargets, type PreviewTarget } from "./preview-targets";

/* In-app preview pipeline (Phase 2), for every previewable file row:
 * Resources & notices (LmsResource) and, from Phase 3, students' submitted
 * task files (LmsTaskAttachment). See lib/files/preview-targets.
 *
 *   enqueue(target, id)   PENDING now; the work runs after the response.
 *   process(target, id)   claim -> read -> convert / thumbnail -> READY | FAILED
 *   sweepPreviews()       the scheduled safety net, across all targets: stale
 *                         PENDING rows (a crashed run) and never-processed files.
 *   retry(target, id)     staff: FAILED (or READY) -> PENDING, then process.
 *
 * Idempotent and safe to retry: derived objects have fixed keys per row, so
 * a rerun overwrites rather than duplicates, and every write is conditional
 * on still holding the lease. The resource-only exports keep their Phase 2
 * names and behaviour. */

export const PREVIEW_LEASE_MS = 10 * 60 * 1000;
/** Matches the upload limit for resource attachments. */
export const MAX_PREVIEW_SOURCE_BYTES = 50 * 1024 * 1024;

const MEDIA_ONLY: ReadonlySet<string> = new Set(["video", "audio"]);

export type ProcessResult = "ready" | "failed" | "skipped";

/** Set PENDING for a row that has a file. Clears the lease and any old error. */
export async function markTargetPending(target: PreviewTarget, id: string) {
  return (await previewTargets[target].update({ id }, { previewStatus: "PENDING", previewError: null, previewUpdatedAt: null })) > 0;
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

/** Call right after a file row is created. Never blocks or fails the caller. */
export async function enqueueTargetPreview(target: PreviewTarget, id: string) {
  try {
    if (await markTargetPending(target, id)) later(() => processTargetPreview(target, id));
  } catch (error) {
    // The scheduled sweep picks up anything that was not marked here.
    console.error("[file-preview] enqueue failed", error instanceof Error ? error.name : "error");
  }
}

async function claim(target: PreviewTarget, id: string, now: Date) {
  return (await previewTargets[target].update({ id, previewStatus: "PENDING", leaseFree: new Date(now.getTime() - PREVIEW_LEASE_MS) }, { previewUpdatedAt: now })) > 0;
}

type Outcome =
  | { status: "READY"; previewKey: string | null; thumbnailKey: string | null; pageCount: number | null }
  | { status: "FAILED"; error: PreviewFailure };

async function build(target: PreviewTarget, id: string): Promise<Outcome> {
  const adapter = previewTargets[target];
  const file = await adapter.file(id);
  if (!file) return { status: "FAILED", error: "no-file" };
  const kind = fileKind(file.contentType, file.filename);

  // Audio and video play from the original over range requests: nothing to make.
  if (MEDIA_ONLY.has(kind)) return { status: "READY", previewKey: null, thumbnailKey: null, pageCount: null };
  if (kind === "other") return { status: "FAILED", error: "unsupported-type" };
  if (file.size !== null && file.size > MAX_PREVIEW_SOURCE_BYTES) return { status: "FAILED", error: "too-large" };
  if (kind === "office" && !gotenbergConfigured()) return { status: "FAILED", error: "converter-not-configured" };

  const store = fileStore(file.bucket);
  const source = await store.get(file.key);
  if (source.length > MAX_PREVIEW_SOURCE_BYTES) return { status: "FAILED", error: "too-large" };
  const thumbKey = adapter.thumbnailKey(id);

  if (kind === "image") {
    const png = await imageThumbnail(source);
    if (png) await store.put(thumbKey, png, "image/png");
    return { status: "READY", previewKey: null, thumbnailKey: png ? thumbKey : null, pageCount: null };
  }

  let pdf = source;
  let previewKey: string | null = null;
  if (kind === "office") {
    const extension = file.filename.split(".").pop()?.toLowerCase() ?? "";
    pdf = await convertToPdf(source, extension);
    previewKey = adapter.derivedKey(id);
    await store.put(previewKey, pdf, "application/pdf");
  }
  const { pageCount, png } = await pdfThumbnail(pdf);
  if (png) await store.put(thumbKey, png, "image/png");
  return { status: "READY", previewKey, thumbnailKey: png ? thumbKey : null, pageCount };
}

function failureCode(error: unknown): PreviewFailure {
  if (error instanceof ConverterFailed) return error.code;
  if (error instanceof ConverterNotConfigured) return "converter-not-configured";
  if (error instanceof FileStorageNotConfigured) return "storage-failed";
  const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
  if (status) return "storage-failed";
  return "unexpected";
}

/** Process one PENDING row. Returns "skipped" when another run holds it or it is not PENDING. */
export async function processTargetPreview(target: PreviewTarget, id: string, now = new Date()): Promise<ProcessResult> {
  if (!(await claim(target, id, now))) return "skipped";
  let outcome: Outcome;
  try {
    outcome = await build(target, id);
  } catch (error) {
    console.error("[file-preview] conversion failed", error instanceof Error ? error.name : "error");
    outcome = { status: "FAILED", error: failureCode(error) };
  }
  // Only the run that still holds the lease may record a result.
  const data =
    outcome.status === "READY"
      ? { previewStatus: "READY", previewKey: outcome.previewKey, thumbnailKey: outcome.thumbnailKey, pageCount: outcome.pageCount, previewError: null }
      : { previewStatus: "FAILED", previewError: outcome.error };
  if (!(await previewTargets[target].update({ id, previewUpdatedAt: now }, data))) return "skipped";
  return outcome.status === "READY" ? "ready" : "failed";
}

/** Staff "retry preview": re-queues a FAILED (or READY) preview and runs it after the response. */
export async function retryTargetPreview(target: PreviewTarget, id: string) {
  const status = await previewTargets[target].status(id);
  if (status === undefined) return false;
  if (parsePreviewStatus(status) === "PENDING") return true;
  if (!(await markTargetPending(target, id))) return false;
  later(() => processTargetPreview(target, id));
  return true;
}

/** The scheduled safety net, across every target. Marks never-processed files
 * PENDING, then processes up to `limit` PENDING rows (in total) whose lease is
 * free or stale, one at a time. */
export async function sweepPreviews(options: { limit?: number; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 20);
  const results = { queued: 0, ready: 0, failed: 0, skipped: 0 };
  for (const target of PREVIEW_TARGETS)
    results.queued += await previewTargets[target].update({ previewStatus: null }, { previewStatus: "PENDING", previewUpdatedAt: null });
  let budget = limit;
  for (const target of PREVIEW_TARGETS) {
    if (budget <= 0) break;
    const due = await previewTargets[target].due(new Date(now.getTime() - PREVIEW_LEASE_MS), budget);
    budget -= due.length;
    for (const id of due) results[await processTargetPreview(target, id, new Date())] += 1;
  }
  return results;
}

/** Remove a deleted row's derived objects, best effort (the row is already gone). */
export async function removeTargetPreviewObjects(target: PreviewTarget, id: string, bucket: BucketName | null) {
  if (!bucket) return;
  try {
    const store = fileStore(bucket);
    const adapter = previewTargets[target];
    await Promise.allSettled([store.delete(adapter.derivedKey(id)), store.delete(adapter.thumbnailKey(id))]);
  } catch {
    // Storage not configured: there is nothing to remove.
  }
}

/* ---------- Phase 2 resource API (unchanged names and behaviour) ---------- */

export const markPreviewPending = (id: string) => markTargetPending("resource", id);
export const enqueuePreview = (id: string) => enqueueTargetPreview("resource", id);
export const processPreview = (id: string, now = new Date()) => processTargetPreview("resource", id, now);
export const retryPreview = (id: string) => retryTargetPreview("resource", id);
export const removePreviewObjects = (id: string, bucket: BucketName | null) => removeTargetPreviewObjects("resource", id, bucket);

/** Which bucket a removed resource's file (and so its derived objects) lived in. */
export const removedBucket = (removed: { storageKey: string | null; fileKey: string | null } | null): BucketName | null =>
  removed?.fileKey ? "attachment" : removed?.storageKey ? "stored" : null;
