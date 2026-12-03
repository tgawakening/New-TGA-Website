"use client";

import * as React from "react";
import { FileIcon, FileImageIcon, FileTextIcon, FileVideoIcon, MusicIcon, PresentationIcon, SheetIcon } from "lucide-react";
import { fileKind, isDeck } from "@/lib/files/file-kind";
import { cn } from "@/lib/utils";
import { UiScope } from "@/components/ui/scope";
import { FileViewerSheet } from "./file-viewer-sheet";
import { usePreviewSource } from "./preview-source";

/* A file card: first-page thumbnail (when there is one), name, type and size.
 * Activating it opens the in-app viewer. Self-contained token scope
 * ([data-ui="island"]), so it sits in older pages without restyling them. */

function sizeLabel(bytes: number | null | undefined) {
  if (bytes === null || bytes === undefined) return "";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function typeLabel(contentType: string | null | undefined, filename: string | null | undefined) {
  const ext = filename?.split(".").pop()?.toUpperCase();
  const kind = fileKind(contentType, filename);
  if (kind === "pdf") return "PDF";
  if (kind === "office") return ext && ext.length <= 4 ? ext : "Document";
  if (kind === "image") return "Image";
  if (kind === "video") return "Video";
  if (kind === "audio") return "Audio";
  return ext && ext.length <= 4 ? ext : "File";
}

function KindIcon({ contentType, filename, className }: { contentType: string | null | undefined; filename: string | null | undefined; className?: string }) {
  const kind = fileKind(contentType, filename);
  const ext = filename?.split(".").pop()?.toLowerCase();
  const Icon =
    kind === "image" ? FileImageIcon
    : kind === "video" ? FileVideoIcon
    : kind === "audio" ? MusicIcon
    : isDeck(contentType, filename) ? PresentationIcon
    : ext === "xlsx" || ext === "xls" ? SheetIcon
    : kind === "pdf" || kind === "office" ? FileTextIcon
    : FileIcon;
  return <Icon aria-hidden="true" className={className} />;
}

export type FileTileProps = {
  id: string;
  title: string;
  filename?: string | null;
  contentType?: string | null;
  sizeBytes?: number | null;
  /** Extra context, e.g. the session it belongs to. */
  detail?: string | null;
  /** Outside the app shell only: render as a self-contained token island in
   * this palette. Omitted, the tile uses the app's own tokens and theme. */
  dark?: boolean;
  className?: string;
  /** Start with the viewer open (deep links and the design preview). */
  defaultOpen?: boolean;
  /** Drawn over each page in the viewer (e.g. a teacher's released marks). */
  overlay?: (page: number) => React.ReactNode;
  /** "row": a compact line for a class's content list (icon, name, type and
   * size, an Open action). Same viewer either way. */
  variant?: "tile" | "row";
};

export function FileTile({ id, title, filename, contentType, sizeBytes, detail, dark, className, defaultOpen = false, overlay, variant = "tile" }: FileTileProps) {
  const source = usePreviewSource();
  const [open, setOpen] = React.useState(defaultOpen);
  const [thumb, setThumb] = React.useState<"loading" | "ok" | "none">("loading");
  // A server-rendered <img> can finish loading before hydration attaches
  // onLoad / onError, so also read its state once it mounts.
  const [wide, setWide] = React.useState(false);
  const loaded = React.useCallback((img: HTMLImageElement) => {
    setWide(img.naturalWidth > img.naturalHeight * 1.2);
    setThumb(img.naturalWidth > 0 ? "ok" : "none");
  }, []);
  const thumbRef = React.useCallback((img: HTMLImageElement | null) => {
    if (img?.complete) loaded(img);
  }, [loaded]);
  const media = ["video", "audio"].includes(fileKind(contentType, filename));
  const meta = [typeLabel(contentType, filename), sizeLabel(sizeBytes), detail].filter(Boolean).join(" · ");

  if (variant === "row") {
    return (
      <div className={className}>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="group flex min-h-16 w-full items-center gap-4 px-4 py-3 text-left transition-colors duration-150 hover:bg-muted sm:px-5"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
            <KindIcon contentType={contentType} filename={filename} className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-base leading-snug font-semibold text-pretty">{title}</span>
            <span className="truncate text-sm text-muted-foreground">{meta}</span>
          </span>
          <span className="shrink-0 text-sm font-semibold text-primary group-hover:underline">{media ? "Play" : "Open"}</span>
        </button>
        <FileViewerSheet fileId={open ? id : null} title={title} open={open} onOpenChange={setOpen} overlay={overlay} />
      </div>
    );
  }

  return (
    <UiScope island={dark !== undefined} dark={Boolean(dark)}>
      <div data-ui={dark !== undefined ? "island" : undefined} className={cn(dark && "dark", className)}>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="group flex w-full items-stretch gap-4 rounded-lg border border-border bg-card p-3 text-left text-card-foreground shadow-card transition-[border-color,transform] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary"
        >
          <span className="relative flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted sm:h-24 sm:w-32">
            {!media && thumb !== "none" && (
              // eslint-disable-next-line @next/next/no-img-element -- redirects to a short-lived signed thumbnail
              <img
                ref={thumbRef}
                src={source.thumbnail(id)}
                alt=""
                loading="lazy"
                onLoad={(event) => loaded(event.currentTarget)}
                onError={() => setThumb("none")}
                className={cn("h-full w-full", wide ? "bg-card object-contain" : "object-cover object-top", thumb !== "ok" && "invisible absolute")}
              />
            )}
            {thumb !== "ok" && <KindIcon contentType={contentType} filename={filename} className="size-8 text-muted-foreground" />}
          </span>
          <span className="flex min-w-0 flex-1 flex-col justify-center gap-1">
            <span className="line-clamp-2 text-base leading-snug font-semibold">{title}</span>
            <span className="truncate text-sm text-muted-foreground">{meta}</span>
            <span className="text-sm font-semibold text-primary group-hover:underline">{media ? "Play" : "Preview"}</span>
          </span>
        </button>
        <FileViewerSheet fileId={open ? id : null} title={title} open={open} onOpenChange={setOpen} overlay={overlay} />
      </div>
    </UiScope>
  );
}
