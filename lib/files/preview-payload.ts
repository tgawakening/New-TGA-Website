import "server-only";
import { fileKind, isDeck, pdfName, type FileKind } from "./file-kind";
import { parsePreviewStatus, PreviewFailure, PREVIEW_FAILURE_TEXT, type PreviewStatus } from "./preview-status";
import { resourceFile, type ResourceFile } from "./resource-file";
import { fileStore } from "./storage";
import { enqueueTargetPreview } from "./preview-pipeline";
import type { PreviewTarget } from "./preview-targets";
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
  const manager = isManager(role);
  return buildPreviewPayload({
    target: "resource",
    id: row.id,
    title: row.title,
    file: resourceFile(row)!,
    state: row,
    allowDownload: manager || row.downloadsAllowed,
    canRetry: manager,
  });
}

/** The payload for any previewable file row (Phase 2 resources, Phase 3 submission
 * files). The caller has already run its access check and decided the download
 * and retry permissions. */
export async function buildPreviewPayload(input: {
  target: PreviewTarget;
  id: string;
  title: string;
  file: ResourceFile;
  state: { previewKey: string | null; previewStatus: string | null; pageCount: number | null; previewError: string | null };
  allowDownload: boolean;
  canRetry: boolean;
}): Promise<PreviewPayload> {
  const { file, state: row } = input;
  const sourceKind = fileKind(file.contentType, file.filename);
  const store = fileStore(file.bucket);
  let status = parsePreviewStatus(row.previewStatus);

  // Files from before this feature: originals that need no conversion are
  // shown straight away; an Office file is queued now and shown when ready.
  if (status === null) {
    if (sourceKind === "office") {
      await enqueueTargetPreview(input.target, input.id);
      status = "PENDING";
    } else if (sourceKind === "other") status = "FAILED";
    else status = "READY";
  }

  const downloadUrl = input.allowDownload
    ? await store.sign({ key: file.key, contentType: file.contentType, filename: file.filename, inline: false, expiresIn: PREVIEW_URL_SECONDS })
    : null;

  const base = {
    id: input.id,
    title: input.title,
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
    canRetry: status === "FAILED" && input.canRetry && sourceKind !== "other",
  };
}

/** A signed link to the first-page thumbnail, or null when there is none. */
export async function thumbnailUrl(row: ResourceFileRecord) {
  const file = resourceFile(row);
  if (!file || !row.thumbnailKey || parsePreviewStatus(row.previewStatus) !== "READY") return null;
  return fileStore(file.bucket).sign({ key: row.thumbnailKey, contentType: "image/png", filename: "thumbnail.png", inline: true, expiresIn: PREVIEW_URL_SECONDS });
}
