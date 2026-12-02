import "server-only";
import { fileKind, isDeck, pdfName, type FileKind } from "./file-kind";
import { parsePreviewStatus, PreviewFailure, PREVIEW_FAILURE_TEXT, type PreviewStatus } from "./preview-status";
import { resourceFile } from "./resource-file";
import { fileStore } from "./storage";
import { enqueuePreview } from "./preview-pipeline";
import { isManager, type FileViewerRole, type ResourceFileRecord } from "./access";

/** Signed preview links live 10 minutes (the brief allows 5 to 10). The viewer
 * asks for a fresh one when a long video outlives it. */
export const PREVIEW_URL_SECONDS = 10 * 60;

/** What GET /api/files/{id}/preview-url returns. Never contains a storage key. */
export type PreviewPayload = {
  id: string;
  title: string;
  filename: string;
  /** How to show it: a converted deck or document is a "pdf" here. */
  kind: FileKind;
  /** True when the original is a slide deck: the viewer offers slide mode. */
  deck: boolean;
  status: PreviewStatus;
  message: string | null;
  url: string | null;
  pageCount: number | null;
  downloadUrl: string | null;
  canRetry: boolean;
  expiresIn: number;
};

export async function previewPayload(row: ResourceFileRecord, role: FileViewerRole): Promise<PreviewPayload> {
  const file = resourceFile(row)!;
  const sourceKind = fileKind(file.contentType, file.filename);
  const store = fileStore(file.bucket);
  const manager = isManager(role);
  let status = parsePreviewStatus(row.previewStatus);

  // Files from before this feature: originals that need no conversion are
  // shown straight away; an Office file is queued now and shown when ready.
  if (status === null) {
    if (sourceKind === "office") {
      await enqueuePreview(row.id);
      status = "PENDING";
    } else if (sourceKind === "other") status = "FAILED";
    else status = "READY";
  }

  const downloadUrl =
    manager || row.downloadsAllowed
      ? await store.sign({ key: file.key, contentType: file.contentType, filename: file.filename, inline: false, expiresIn: PREVIEW_URL_SECONDS })
      : null;

  const base = {
    id: row.id,
    title: row.title,
    filename: file.filename,
    deck: isDeck(file.contentType, file.filename),
    pageCount: row.pageCount,
    downloadUrl,
    expiresIn: PREVIEW_URL_SECONDS,
  };

  if (status === "READY") {
    const converted = sourceKind === "office";
    if (converted && !row.previewKey) status = "FAILED";
    else {
      const url = await store.sign(
        converted
          ? { key: row.previewKey!, contentType: "application/pdf", filename: pdfName(file.filename), inline: true, expiresIn: PREVIEW_URL_SECONDS }
          : { key: file.key, contentType: file.contentType, filename: file.filename, inline: true, expiresIn: PREVIEW_URL_SECONDS },
      );
      return { ...base, kind: converted ? "pdf" : sourceKind, status, message: null, url, canRetry: false };
    }
  }

  const failure = PreviewFailure.safeParse(row.previewError);
  return {
    ...base,
    kind: sourceKind,
    status,
    message: status === "FAILED" ? PREVIEW_FAILURE_TEXT[failure.success ? failure.data : sourceKind === "other" ? "unsupported-type" : "unexpected"] : null,
    url: null,
    canRetry: status === "FAILED" && manager && sourceKind !== "other",
  };
}

/** A signed link to the first-page thumbnail, or null when there is none. */
export async function thumbnailUrl(row: ResourceFileRecord) {
  const file = resourceFile(row);
  if (!file || !row.thumbnailKey || parsePreviewStatus(row.previewStatus) !== "READY") return null;
  return fileStore(file.bucket).sign({ key: row.thumbnailKey, contentType: "image/png", filename: "thumbnail.png", inline: true, expiresIn: PREVIEW_URL_SECONDS });
}
