/* What kind of file this is, for preview. Pure and client-safe: shared by the
 * conversion pipeline (server) and the viewer (browser). */

export type FileKind = "pdf" | "office" | "image" | "video" | "audio" | "other";

/** Formats the internal converter (Gotenberg / LibreOffice) turns into PDF. */
const OFFICE_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
]);
const OFFICE_EXTENSIONS = new Set(["pptx", "ppt", "docx", "doc", "xlsx", "xls"]);
const DECK_EXTENSIONS = new Set(["pptx", "ppt"]);
const DECK_TYPES = new Set(["application/vnd.openxmlformats-officedocument.presentationml.presentation", "application/vnd.ms-powerpoint"]);

/** Images every browser draws in an <img> (HEIC is not one of them). */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const extensionOf = (filename: string | null | undefined) => filename?.split(".").pop()?.toLowerCase() ?? "";

export function fileKind(contentType: string | null | undefined, filename?: string | null): FileKind {
  const type = (contentType ?? "").toLowerCase().split(";")[0].trim();
  const ext = extensionOf(filename);
  if (type === "application/pdf" || (!type && ext === "pdf")) return "pdf";
  if (OFFICE_TYPES.has(type) || (!type || type === "application/octet-stream") && OFFICE_EXTENSIONS.has(ext)) return "office";
  if (IMAGE_TYPES.has(type)) return "image";
  if (type.startsWith("video/") && type !== "video/x-external-recording") return "video";
  if (type.startsWith("audio/")) return "audio";
  return "other";
}

/** A slide deck: its converted PDF opens in slide mode (one page per screen). */
export function isDeck(contentType: string | null | undefined, filename?: string | null) {
  return DECK_TYPES.has((contentType ?? "").toLowerCase()) || DECK_EXTENSIONS.has(extensionOf(filename));
}

/** "Lecture 3.pptx" -> "Lecture 3.pdf", for the converted preview's name. */
export function pdfName(filename: string | null | undefined) {
  const base = (filename || "file").replace(/\.[^.]+$/, "");
  return `${base}.pdf`;
}
