"use client";

import * as React from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import { cn } from "@/lib/utils";
import { PageSkeleton, StageSkeleton } from "./stage-skeleton";

/* PDF.js worker, served from our own origin. public/pdf.worker.min.mjs is
 * copied from the exact pdfjs-dist version react-pdf depends on
 * (npm run pdf-worker:copy; re-run after every react-pdf upgrade, and
 * npm run test:file-preview fails if they drift). The ?v= query busts the
 * browser cache on upgrade; PDF.js also refuses a mismatched worker. */
pdfjs.GlobalWorkerOptions.workerSrc = `/pdf.worker.min.mjs?v=${pdfjs.version}`;

/* One full fetch of the signed URL (no range requests): the 10-minute link is
 * used once, so a long reading session never hits an expired signature. */
const OPTIONS = { disableRange: true } as const;

export type PdfMode = "scroll" | "slide";

export type PdfDocumentHandle = { goTo: (page: number) => void };

type Props = {
  url: string;
  mode: PdfMode;
  zoom: number;
  page: number;
  showRail: boolean;
  onPages: (count: number) => void;
  /** Reports the page in view while scrolling. Keep it stable (a state setter). */
  onPage: (page: number) => void;
  /** Navigate to a page (rail click). */
  onSelect: (page: number) => void;
  onError: () => void;
  /** Drawn over each page, sized to it (e.g. the review annotation layer). */
  renderOverlay?: (page: number) => React.ReactNode;
};

/** A page with an optional overlay exactly covering it. */
function OverlaidPage({ overlay, children }: { overlay?: React.ReactNode; children: React.ReactNode }) {
  if (!overlay) return <>{children}</>;
  return (
    <div className="relative">
      {children}
      <div className="absolute inset-0">{overlay}</div>
    </div>
  );
}

class LoadBoundary extends React.Component<{ onError: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** The element's size. Keyed on the element itself, not a ref: the stage
 * mounts only after the document stops suspending. */
function useSize(el: HTMLElement | null) {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  React.useEffect(() => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return size;
}

/** Mounts its children only once it scrolls near the viewport (lazy pages). */
function NearView({ root, height, children, onVisible, pageNumber }: { root: HTMLElement | null; height: number; children: React.ReactNode; onVisible?: (page: number) => void; pageNumber: number }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [near, setNear] = React.useState(false);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || !root) return;
    const lazy = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { root, rootMargin: "1200px 0px" });
    // "Current page" = the page crossing a reading line a third of the way down.
    const current = new IntersectionObserver(([entry]) => entry.isIntersecting && onVisible?.(pageNumber), { root, rootMargin: "-33% 0px -66% 0px", threshold: 0 });
    lazy.observe(el);
    if (onVisible) current.observe(el);
    return () => {
      lazy.disconnect();
      current.disconnect();
    };
  }, [root, onVisible, pageNumber]);
  return (
    <div ref={ref} data-page={pageNumber} style={{ minHeight: height }}>
      {near ? children : null}
    </div>
  );
}

export const PdfDocument = React.forwardRef<PdfDocumentHandle, Props>(function PdfDocument({ url, mode, zoom, page, showRail, onPages, onPage, onSelect, onError, renderOverlay }, handle) {
  const [stageEl, setStageEl] = React.useState<HTMLDivElement | null>(null);
  const size = useSize(stageEl);
  const [count, setCount] = React.useState(0);
  const [ratio, setRatio] = React.useState(1.414);

  React.useImperativeHandle(handle, () => ({
    goTo(target: number) {
      if (mode === "scroll") stageEl?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ block: "start" });
    },
  }), [mode, stageEl]);

  // Fit width in scroll mode; fit the whole page in slide mode. Zoom multiplies it.
  const gutter = 32;
  const available = Math.max(200, size.width - gutter);
  const fitWidth = Math.min(available, 1100);
  const slideWidth = Math.min(available, Math.max(200, (size.height - gutter) / ratio));
  const width = Math.round((mode === "slide" ? slideWidth : fitWidth) * zoom);

  return (
    <LoadBoundary onError={onError}>
      <React.Suspense fallback={<StageSkeleton showRail={showRail} />}>
        <Document
          file={url}
          options={OPTIONS}
          onLoadSuccess={({ numPages }) => {
            setCount(numPages);
            onPages(numPages);
          }}
          onLoadError={onError}
          className="flex min-h-0 flex-1"
        >
          {showRail && count > 0 && (
            <nav aria-label="Pages" className="hidden w-40 shrink-0 overflow-y-auto border-r border-border bg-card p-3 lg:block">
              <ol className="flex flex-col gap-3">
                {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
                  <li key={n}>
                    <button
                      type="button"
                      onClick={() => onSelect(n)}
                      aria-current={n === page ? "page" : undefined}
                      className={cn(
                        "flex w-full flex-col items-center gap-1 rounded-md p-1.5 text-sm text-muted-foreground transition-colors duration-150 hover:bg-muted",
                        n === page && "bg-accent text-accent-foreground",
                      )}
                    >
                      <RailPage n={n} ratio={ratio} active={n === page} />
                      <span className="tabular-nums">
                        <span className="sr-only">Page </span>
                        {n}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <div ref={setStageEl} className="relative min-w-0 flex-1 overflow-auto bg-muted" tabIndex={-1}>
            {size.width > 0 &&
              (mode === "slide" ? (
                <div className="flex min-h-full items-center justify-center p-4">
                  <React.Suspense fallback={<PageSkeleton width={width} ratio={ratio} />}>
                    <OverlaidPage overlay={renderOverlay?.(Math.min(page, Math.max(count, 1)))}>
                      <Page
                        key={page}
                        pageNumber={Math.min(page, Math.max(count, 1))}
                        width={width}
                        className="overflow-hidden rounded-md shadow-card"
                        onLoadSuccess={(p) => setRatio(p.originalHeight / p.originalWidth)}
                      />
                    </OverlaidPage>
                  </React.Suspense>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-4 p-4">
                  {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
                    <NearView key={n} root={stageEl} height={Math.round(width * ratio)} pageNumber={n} onVisible={onPage}>
                      <React.Suspense fallback={<PageSkeleton width={width} ratio={ratio} />}>
                        <OverlaidPage overlay={renderOverlay?.(n)}>
                          <Page
                            pageNumber={n}
                            width={width}
                            className="overflow-hidden rounded-md shadow-card"
                            onLoadSuccess={n === 1 ? (p) => setRatio(p.originalHeight / p.originalWidth) : undefined}
                          />
                        </OverlaidPage>
                      </React.Suspense>
                    </NearView>
                  ))}
                </div>
              ))}
          </div>
        </Document>
      </React.Suspense>
    </LoadBoundary>
  );
});

function RailPage({ n, ratio, active }: { n: number; ratio: number; active: boolean }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [near, setNear] = React.useState(false);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { rootMargin: "400px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <span ref={ref} className="block overflow-hidden rounded-sm border border-border bg-card" style={{ width: 112, height: Math.round(112 * ratio) }}>
      {near && (
        <React.Suspense fallback={null}>
          <Page pageNumber={n} width={112} renderTextLayer={false} renderAnnotationLayer={false} />
        </React.Suspense>
      )}
    </span>
  );
}
