"use client";

import * as React from "react";
import { ExternalLinkIcon, FileTextIcon, PaperclipIcon } from "lucide-react";
import type { StudentResource } from "@/lib/lms/content";
import { FileTile } from "@/components/files/file-tile";
import { FileViewerSheet } from "@/components/files/file-viewer-sheet";
import { PreviewSourceProvider, type PreviewSource } from "@/components/files/preview-source";

/* Resources attached to a task: files open in the shared viewer, links open
 * in a new tab. The list was filtered on the server for the viewer. `source`
 * sets where files load from (the resource endpoints); without it the
 * surrounding source is used. */

export function TaskResources({ resources, title = "You will need", source }: { resources: StudentResource[]; title?: string; source?: PreviewSource }) {
  if (!resources.length) return null;
  const list = (
    <ul className="grid gap-2 sm:grid-cols-2">
      {resources.map((r) => (
        <li key={r.id}>
          {r.kind === "FILE" || r.fileHref ? (
            <FileTile id={r.id} title={r.title} filename={r.fileName} contentType={r.contentType} sizeBytes={r.sizeBytes} />
          ) : (
            <a href={r.href} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 font-semibold text-primary hover:underline">
              <ExternalLinkIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{r.title}</span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
      {source ? <PreviewSourceProvider value={source}>{list}</PreviewSourceProvider> : list}
    </div>
  );
}

/** The same list as compact chips (the review header): files open in the
 * shared viewer, links in a new tab. */
export function TaskResourceChips({ resources, source }: { resources: StudentResource[]; source?: PreviewSource }) {
  const [open, setOpen] = React.useState<StudentResource | null>(null);
  if (!resources.length) return null;
  const chip = "inline-flex min-h-9 max-w-72 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground";
  const body = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
        <PaperclipIcon className="size-4" aria-hidden="true" /> Attached
      </span>
      {resources.map((r) =>
        r.kind === "FILE" || r.fileHref ? (
          <button key={r.id} type="button" onClick={() => setOpen(r)} className={chip}>
            <FileTextIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{r.title}</span>
          </button>
        ) : (
          <a key={r.id} href={r.href} target="_blank" rel="noopener noreferrer" className={chip}>
            <ExternalLinkIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{r.title}</span>
          </a>
        ),
      )}
      <FileViewerSheet fileId={open?.id ?? null} title={open?.title} open={Boolean(open)} onOpenChange={(value) => !value && setOpen(null)} />
    </div>
  );
  return source ? <PreviewSourceProvider value={source}>{body}</PreviewSourceProvider> : body;
}
