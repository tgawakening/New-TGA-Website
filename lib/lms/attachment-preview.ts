/**
 * Task-submission attachments that the browser may show inline (the Student
 * progress viewer). Shared by the attachment route and the client viewer so
 * both agree. Raster images and PDFs only: SVG and anything else is always a
 * download.
 */
const INLINE_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
]);

export function attachmentInlineKind(contentType: string | null | undefined): "image" | "pdf" | null {
  const type = (contentType || "").split(";")[0].trim().toLowerCase();
  if (!INLINE_TYPES.has(type)) return null;
  return type === "application/pdf" ? "pdf" : "image";
}

/** The attachment route: a download by default, inline with ?disposition=inline. */
export function attachmentUrl(id: string, inline = false) {
  return `/api/sirah/tasks/attachments/${encodeURIComponent(id)}${inline ? "?disposition=inline" : ""}`;
}

const TYPE_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "application/msword": "Word document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word document",
  "application/vnd.ms-powerpoint": "PowerPoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint",
  "application/vnd.ms-excel": "Spreadsheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Spreadsheet",
  "text/plain": "Text file",
};

export function attachmentTypeLabel(contentType: string | null | undefined, filename: string) {
  const type = (contentType || "").split(";")[0].trim().toLowerCase();
  if (TYPE_LABELS[type]) return TYPE_LABELS[type];
  if (type.startsWith("image/")) return `${type.slice(6).toUpperCase()} image`;
  const extension = filename.includes(".") ? filename.split(".").pop() : "";
  return extension ? `${extension.toUpperCase()} file` : "File";
}

export function attachmentSizeLabel(bytes: number | null | undefined) {
  if (!bytes || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
