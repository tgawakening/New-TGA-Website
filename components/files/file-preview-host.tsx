"use client";

import * as React from "react";
import { UiScope } from "@/components/ui/scope";
import { FileViewerSheet } from "./file-viewer-sheet";

/* Opens the in-app viewer for any existing file link marked with
 * data-file-preview="<resource id>" (and optionally data-file-title). Mount it
 * once per page. Progressive enhancement: without JavaScript, or with a
 * modifier key / middle click, the link behaves exactly as before. */
/** Inside the app shell the viewer uses the app's tokens and theme; a page
 * outside it passes `island` (and `dark` for the dark palette). */
export function FilePreviewHost({ island = false, dark = false }: { island?: boolean; dark?: boolean }) {
  const [target, setTarget] = React.useState<{ id: string; title: string } | null>(null);

  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[data-file-preview]");
      if (!(link instanceof HTMLAnchorElement)) return;
      const id = link.dataset.filePreview;
      if (!id || !/^[A-Za-z0-9_-]{1,191}$/.test(id)) return;
      event.preventDefault();
      setTarget({ id, title: link.dataset.fileTitle || link.textContent?.trim() || "File" });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  return (
    <UiScope island={island} dark={dark}>
      <FileViewerSheet fileId={target?.id ?? null} title={target?.title} open={target !== null} onOpenChange={(open) => !open && setTarget(null)} />
    </UiScope>
  );
}
