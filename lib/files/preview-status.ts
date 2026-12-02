import { z } from "zod";

/* previewStatus is a plain String column (no enum or CHECK in the database);
 * this schema is the single place its values are defined and validated. */

export const PreviewStatus = z.enum(["PENDING", "READY", "FAILED"]);
export type PreviewStatus = z.infer<typeof PreviewStatus>;

/** A stored value, or null when the column is empty or holds anything unexpected. */
export function parsePreviewStatus(value: unknown): PreviewStatus | null {
  const parsed = PreviewStatus.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Short failure codes kept in previewError (never storage messages, keys or URLs). */
export const PreviewFailure = z.enum([
  "no-file",
  "unsupported-type",
  "too-large",
  "converter-not-configured",
  "converter-failed",
  "converter-timeout",
  "storage-failed",
  "unexpected",
]);
export type PreviewFailure = z.infer<typeof PreviewFailure>;

export const PREVIEW_FAILURE_TEXT: Record<PreviewFailure, string> = {
  "no-file": "There is no file to preview.",
  "unsupported-type": "This file type cannot be previewed.",
  "too-large": "This file is too large to preview.",
  "converter-not-configured": "The document converter is not set up yet.",
  "converter-failed": "The document could not be converted.",
  "converter-timeout": "Converting the document took too long.",
  "storage-failed": "The file could not be read or saved.",
  unexpected: "Something went wrong preparing the preview.",
};

/** A short status line for staff lists, or null when there is nothing to say. */
export function previewStatusLine(status: unknown, error: unknown): { text: string; failed: boolean } | null {
  const parsed = parsePreviewStatus(status);
  if (parsed === "READY") return { text: "Preview ready", failed: false };
  if (parsed === "PENDING") return { text: "Preparing preview", failed: false };
  if (parsed === "FAILED") {
    const reason = PreviewFailure.safeParse(error);
    return { text: `Preview failed: ${PREVIEW_FAILURE_TEXT[reason.success ? reason.data : "unexpected"].replace(/\.$/, "").toLowerCase()}`, failed: true };
  }
  return null;
}
