"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  DownloadIcon,
  ExternalLinkIcon,
  FileWarningIcon,
  GalleryVerticalIcon,
  LoaderCircleIcon,
  MinusIcon,
  PanelLeftIcon,
  PlusIcon,
  PresentationIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import type { PreviewPayload } from "@/lib/files/preview-payload";
import { cn } from "@/lib/utils";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { PdfDocumentHandle, PdfMode } from "./pdf-document";
import { StageSkeleton } from "./stage-skeleton";
import { usePreviewSource, type PreviewLoad } from "./preview-source";

/* The in-app file viewer: a full-screen sheet over any page.
 *   PDF (and Office files converted to PDF): react-pdf, a page rail, zoom,
 *     page x / y, slide mode for decks (arrow keys), lazy pages on scroll.
 *   Image: a lightbox with zoom.  Video / audio: native players.
 *   PENDING: "Preparing preview", polling until READY or FAILED.
 *   FAILED: the reason and, where allowed, a download; staff can retry.
 * Every URL comes from GET /api/files/{id}/preview-url, which runs the access
 * check before signing anything. react-pdf loads only when a PDF is shown. */

const PdfDocument = dynamic(() => import("./pdf-document").then((m) => m.PdfDocument), {
  ssr: false,
  loading: () => <StageSkeleton showRail />,
});

type Load = PreviewLoad;

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const POLL_MS = [2000, 3000, 5000, 8000, 10000];
const POLL_LIMIT_MS = 6 * 60 * 1000;

function usePreview(id: string | null) {
  const source = usePreviewSource();
  const [load, setLoad] = React.useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let timer: number | undefined;
    const started = Date.now();
    let tick = 0;
    const run = async () => {
      const next = await source.load(id);
      if (cancelled) return;
      setLoad(next);
      if (next.state === "ready" && next.data.status === "PENDING" && Date.now() - started < POLL_LIMIT_MS) {
        timer = window.setTimeout(run, POLL_MS[Math.min(tick++, POLL_MS.length - 1)]);
      }
    };
    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [id, attempt, source]);

  const reload = React.useCallback(() => {
    setLoad({ state: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return { load, reload };
}

export function FileViewerSheet({ fileId, title, open, onOpenChange, overlay }: { fileId: string | null; title?: string; open: boolean; onOpenChange: (open: boolean) => void; overlay?: (page: number) => React.ReactNode }) {
  const { load, reload } = usePreview(open ? fileId : null);
  const data = load.state === "ready" ? load.data : null;
  const heading = data?.title || title || "File";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showClose={false}
        aria-describedby={undefined}
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 flex-col gap-0 rounded-none border-0 bg-background p-0 data-[state=open]:zoom-in-100"
      >
        {open && fileId && <Viewer key={fileId} fileId={fileId} heading={heading} load={load} reload={reload} overlay={overlay} />}
      </DialogContent>
    </Dialog>
  );
}

/** The viewer inline in a page (e.g. the review workspace's left pane), with
 * an optional overlay drawn over every page (or the image). */
export function FileViewer({ fileId, title, overlay, headerExtra }: { fileId: string; title?: string; overlay?: (page: number) => React.ReactNode; headerExtra?: React.ReactNode }) {
  const { load, reload } = usePreview(fileId);
  const data = load.state === "ready" ? load.data : null;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background">
      <Viewer key={fileId} fileId={fileId} heading={data?.title || title || "File"} load={load} reload={reload} chrome="inline" overlay={overlay} headerExtra={headerExtra} />
    </div>
  );
}

function Viewer({
  fileId,
  heading,
  load,
  reload,
  chrome = "sheet",
  overlay,
  headerExtra,
}: {
  fileId: string;
  heading: string;
  load: Load;
  reload: () => void;
  chrome?: "sheet" | "inline";
  overlay?: (page: number) => React.ReactNode;
  headerExtra?: React.ReactNode;
}) {
  const inline = chrome === "inline";
  const data = load.state === "ready" ? load.data : null;
  const showsPdf = data?.status === "READY" && data.kind === "pdf" && Boolean(data.url);
  const [mode, setMode] = React.useState<PdfMode | null>(null);
  const activeMode: PdfMode = mode ?? (data?.deck ? "slide" : "scroll");
  const [zoomIndex, setZoomIndex] = React.useState(2);
  const zoom = ZOOMS[zoomIndex];
  const [pages, setPages] = React.useState(data?.pageCount ?? 0);
  const [page, setPage] = React.useState(1);
  const [rail, setRail] = React.useState(true);
  const [pdfFailed, setPdfFailed] = React.useState(false);
  const doc = React.useRef<PdfDocumentHandle>(null);
  const canZoom = showsPdf || (data?.status === "READY" && data.kind === "image");

  const goTo = React.useCallback(
    (target: number) => {
      const next = Math.min(Math.max(1, target), Math.max(pages, 1));
      setPage(next);
      doc.current?.goTo(next);
    },
    [pages],
  );

  // Keyboard: arrows / Page keys move between slides; + / - / 0 zoom.
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (canZoom && (event.key === "+" || event.key === "=")) setZoomIndex((i) => Math.min(i + 1, ZOOMS.length - 1));
      else if (canZoom && event.key === "-") setZoomIndex((i) => Math.max(i - 1, 0));
      else if (canZoom && event.key === "0") setZoomIndex(2);
      // Inline, the host page owns the arrow keys (the review workspace moves between students).
      else if (inline) return;
      else if (showsPdf && activeMode === "slide" && ["ArrowRight", "ArrowDown", "PageDown", " "].includes(event.key)) goTo(page + 1);
      else if (showsPdf && activeMode === "slide" && ["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) goTo(page - 1);
      else if (showsPdf && activeMode === "slide" && event.key === "Home") goTo(1);
      else if (showsPdf && activeMode === "slide" && event.key === "End") goTo(pages);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeMode, canZoom, goTo, inline, page, pages, showsPdf]);

  const status = load.state === "loading" ? "Loading the file" : data?.status === "PENDING" ? "Preparing a preview" : data?.status === "FAILED" ? "Preview not available" : null;

  return (
    <>
      <header className="flex min-h-16 shrink-0 items-center gap-2 border-b border-border bg-card px-2 sm:px-4">
        {!inline && (
          <DialogClose className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground">
            <XIcon className="size-5" aria-hidden="true" />
            <span className="sr-only">Close preview</span>
          </DialogClose>
        )}
        {inline ? (
          <div className="min-w-0 flex-1 pl-2">
            <h2 className="truncate text-base leading-tight font-semibold">{heading}</h2>
            <p className="truncate text-sm text-muted-foreground">{data ? describe(data) : "Opening…"}</p>
          </div>
        ) : (
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-base leading-tight font-semibold sm:text-lg">{heading}</DialogTitle>
            <DialogDescription className="truncate text-sm text-muted-foreground">
              {data ? describe(data) : "Opening…"}
            </DialogDescription>
          </div>
        )}
        {headerExtra}

        {showsPdf && pages > 0 && (
          <p className="shrink-0 text-sm text-muted-foreground tabular-nums" aria-live="polite">
            <span className="sr-only">Page </span>
            {page} / {pages}
          </p>
        )}

        {canZoom && (
          <div className="hidden items-center rounded-full border border-border bg-background p-0.5 md:flex" role="group" aria-label="Zoom">
            <IconButton label="Zoom out" onClick={() => setZoomIndex((i) => Math.max(i - 1, 0))} disabled={zoomIndex === 0}>
              <MinusIcon />
            </IconButton>
            <button type="button" onClick={() => setZoomIndex(2)} className="min-w-14 rounded-full px-1 text-sm font-semibold tabular-nums hover:bg-muted" title="Reset zoom">
              {Math.round(zoom * 100)}%
            </button>
            <IconButton label="Zoom in" onClick={() => setZoomIndex((i) => Math.min(i + 1, ZOOMS.length - 1))} disabled={zoomIndex === ZOOMS.length - 1}>
              <PlusIcon />
            </IconButton>
          </div>
        )}

        {showsPdf && (
          <>
            <IconButton
              label={activeMode === "slide" ? "Scroll through pages" : "Slide mode, one page per screen"}
              pressed={activeMode === "slide"}
              onClick={() => setMode(activeMode === "slide" ? "scroll" : "slide")}
            >
              {activeMode === "slide" ? <GalleryVerticalIcon /> : <PresentationIcon />}
            </IconButton>
            <IconButton label={rail ? "Hide page thumbnails" : "Show page thumbnails"} pressed={rail} onClick={() => setRail((v) => !v)} className="hidden lg:inline-flex">
              <PanelLeftIcon />
            </IconButton>
          </>
        )}

        {data?.url && (
          <a
            href={data.url}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground sm:inline-flex"
          >
            <ExternalLinkIcon className="size-5" aria-hidden="true" />
            <span className="sr-only">Open in a new tab</span>
          </a>
        )}
        {data?.downloadUrl && (
          <Button asChild size="sm" variant="secondary" className="min-h-11 shrink-0">
            <a href={data.downloadUrl} rel="noopener noreferrer">
              <DownloadIcon aria-hidden="true" />
              <span className="hidden sm:inline">Download</span>
              <span className="sr-only sm:hidden">Download</span>
            </a>
          </Button>
        )}
      </header>

      <span className="sr-only" role="status" aria-live="polite">
        {status ?? ""}
      </span>

      <div className="flex min-h-0 flex-1">
        {load.state === "loading" && <StageSkeleton showRail={false} />}
        {load.state === "error" && <Notice icon={<FileWarningIcon />} title={load.message} action={<Button onClick={reload}>Try again</Button>} />}
        {data?.status === "PENDING" && <Preparing data={data} />}
        {data?.status === "FAILED" && <Failed fileId={fileId} data={data} onRetried={reload} />}
        {data?.status === "READY" && data.url && !pdfFailed && (
          <>
            {data.kind === "pdf" && (
              <PdfDocument
                ref={doc}
                url={data.url}
                mode={activeMode}
                zoom={zoom}
                page={page}
                showRail={rail}
                onPages={setPages}
                onPage={setPage}
                onSelect={goTo}
                onError={() => setPdfFailed(true)}
                renderOverlay={overlay}
              />
            )}
            {data.kind === "image" && <ImageStage url={data.url} alt={data.title} zoom={zoom} overlay={overlay?.(1)} />}
            {(data.kind === "video" || data.kind === "audio") && <MediaStage fileId={fileId} data={data} />}
          </>
        )}
        {pdfFailed && data && (
          <Notice
            icon={<FileWarningIcon />}
            title="This preview could not be shown."
            body={data.downloadUrl ? "You can still download the file." : "Please try again later."}
            action={
              <div className="flex flex-wrap justify-center gap-3">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPdfFailed(false);
                    reload();
                  }}
                >
                  Try again
                </Button>
                {data.downloadUrl && (
                  <Button asChild>
                    <a href={data.downloadUrl}>
                      <DownloadIcon aria-hidden="true" /> Download instead
                    </a>
                  </Button>
                )}
              </div>
            }
          />
        )}
      </div>

      {showsPdf && activeMode === "slide" && pages > 1 && (
        <footer className="flex shrink-0 items-center justify-center gap-3 border-t border-border bg-card px-3 py-2">
          <Button variant="secondary" size="sm" className="min-h-11" onClick={() => goTo(page - 1)} disabled={page <= 1}>
            Previous
          </Button>
          <span className="min-w-20 text-center text-sm text-muted-foreground tabular-nums">
            {page} / {pages}
          </span>
          <Button variant="secondary" size="sm" className="min-h-11" onClick={() => goTo(page + 1)} disabled={page >= pages}>
            Next
          </Button>
        </footer>
      )}
    </>
  );
}

function describe(data: PreviewPayload) {
  const parts = [data.filename];
  if (data.pageCount) parts.push(`${data.pageCount} ${data.pageCount === 1 ? "page" : "pages"}`);
  return parts.join(" · ");
}

function IconButton({ label, children, onClick, disabled, pressed, className }: { label: string; children: React.ReactNode; onClick: () => void; disabled?: boolean; pressed?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground disabled:opacity-40 [&_svg]:size-5",
        pressed && "text-primary",
        className,
      )}
    >
      {children}
      <span className="sr-only">{label}</span>
    </button>
  );
}

function Notice({ icon, title, body, action }: { icon: React.ReactNode; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-muted p-6 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-card text-muted-foreground shadow-card [&_svg]:size-6" aria-hidden="true">
        {icon}
      </span>
      <p className="max-w-md text-lg font-semibold text-balance">{title}</p>
      {body && <p className="max-w-md text-base text-muted-foreground">{body}</p>}
      {action}
    </div>
  );
}

function Preparing({ data }: { data: PreviewPayload }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 bg-muted p-6 text-center">
      <div className="relative" aria-hidden="true">
        <Skeleton className="h-52 w-40 bg-card shadow-card" />
        <LoaderCircleIcon className="absolute inset-0 m-auto size-8 text-primary motion-safe:animate-spin" />
      </div>
      <div className="flex max-w-md flex-col gap-1.5">
        <p className="text-lg font-semibold">Preparing a preview</p>
        <p className="text-base text-muted-foreground">
          {data.deck ? "Slide decks take a minute to prepare." : "This usually takes under a minute."} This page updates by itself.
        </p>
      </div>
      {data.downloadUrl && (
        <Button asChild variant="secondary">
          <a href={data.downloadUrl}>
            <DownloadIcon aria-hidden="true" /> Download the original
          </a>
        </Button>
      )}
    </div>
  );
}

function Failed({ fileId, data, onRetried }: { fileId: string; data: PreviewPayload; onRetried: () => void }) {
  const source = usePreviewSource();
  const [retrying, setRetrying] = React.useState(false);
  const [problem, setProblem] = React.useState("");
  const retry = async () => {
    setRetrying(true);
    setProblem("");
    if (await source.retry(fileId)) onRetried();
    else {
      setProblem("The preview could not be retried. Please try again.");
      setRetrying(false);
    }
  };
  return (
    <Notice
      icon={<FileWarningIcon />}
      title={data.message || "This file cannot be previewed."}
      body={data.downloadUrl ? "You can download it to open on your device." : "Ask your teacher if you need a copy."}
      action={
        <div className="flex flex-col items-center gap-3">
          <div className="flex flex-wrap justify-center gap-3">
            {data.downloadUrl && (
              <Button asChild>
                <a href={data.downloadUrl}>
                  <DownloadIcon aria-hidden="true" /> Download instead
                </a>
              </Button>
            )}
            {data.canRetry && (
              <Button variant="secondary" onClick={retry} disabled={retrying}>
                <RotateCcwIcon aria-hidden="true" className={retrying ? "motion-safe:animate-spin" : undefined} />
                {retrying ? "Retrying…" : "Retry preview"}
              </Button>
            )}
          </div>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
        </div>
      }
    />
  );
}

function ImageStage({ url, alt, zoom, overlay }: { url: string; alt: string; zoom: number; overlay?: React.ReactNode }) {
  const [loaded, setLoaded] = React.useState(false);
  return (
    <div className="flex min-w-0 flex-1 overflow-auto bg-muted">
      <div className="m-auto flex p-4" style={zoom > 1 ? { width: `${zoom * 100}%` } : undefined}>
        {!loaded && <Skeleton className="aspect-[4/3] w-[min(80vw,48rem)] bg-card" />}
        {/* The overlay box is the image's own box, so 0-1 coordinates map onto it exactly. */}
        <div className={cn("relative", !loaded && "hidden", zoom > 1 && "w-full")}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; next/image would proxy and cache it */}
          <img
            src={url}
            alt={alt}
            onLoad={() => setLoaded(true)}
            className={cn("block rounded-md object-contain shadow-card", zoom > 1 ? "w-full" : "max-h-[calc(100dvh-8rem)] max-w-full")}
            style={zoom < 1 ? { maxWidth: `${zoom * 100}%` } : undefined}
          />
          {overlay && <div className="absolute inset-0">{overlay}</div>}
        </div>
      </div>
    </div>
  );
}

/* Native players over the signed URL (range requests work as usual). If the
 * 10-minute link expires mid-way, fetch a fresh one and resume in place. */
function MediaStage({ fileId, data }: { fileId: string; data: PreviewPayload }) {
  const source = usePreviewSource();
  const [url, setUrl] = React.useState(data.url!);
  const ref = React.useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const refreshing = React.useRef(false);
  const onError = async () => {
    const media = ref.current;
    if (!media || refreshing.current) return;
    refreshing.current = true;
    const at = media.currentTime;
    const wasPlaying = !media.paused;
    const next = await source.load(fileId);
    if (next.state === "ready" && next.data.url) {
      setUrl(next.data.url);
      requestAnimationFrame(() => {
        if (!ref.current) return;
        ref.current.currentTime = at;
        if (wasPlaying) void ref.current.play().catch(() => {});
      });
    }
    refreshing.current = false;
  };
  return (
    <div className="flex flex-1 items-center justify-center bg-muted p-4">
      {data.kind === "video" ? (
        <video ref={ref} src={url} controls playsInline preload="metadata" onError={onError} className="max-h-full w-full max-w-5xl rounded-md bg-black shadow-card">
          Your browser cannot play this video. {data.downloadUrl && <a href={data.downloadUrl}>Download it instead.</a>}
        </video>
      ) : (
        <div className="flex w-full max-w-xl flex-col gap-3 rounded-lg border border-border bg-card p-5 shadow-card">
          <p className="font-semibold">{data.title}</p>
          <audio ref={ref} src={url} controls preload="metadata" onError={onError} className="w-full">
            Your browser cannot play this audio.
          </audio>
        </div>
      )}
    </div>
  );
}
