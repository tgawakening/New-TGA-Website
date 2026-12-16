"use client";

import { useEffect, useRef, useState } from "react";
import { attachmentInlineKind, attachmentSizeLabel, attachmentTypeLabel, attachmentUrl } from "@/lib/lms/attachment-preview";
import s from "./progress.module.css";

export type ProgressAttachment = { id: string; filename: string; contentType: string; sizeBytes: number };

/** The in-page viewer: a right-side drawer over a backdrop. Images and PDFs
 * load from the attachment route's inline mode (which redirects to a
 * short-lived private link); other types offer the download only. Closes on
 * Escape (native to <dialog>), on a backdrop click and on Close. */
function AttachmentViewer({ file, onClose }: { file: ProgressAttachment; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const kind = attachmentInlineKind(file.contentType);
  useEffect(() => {
    const element = dialog.current;
    // No cleanup close(): the dialog leaves the DOM on unmount, and a close in
    // Strict Mode's re-run would fire onClose and shut the viewer at once.
    if (element && !element.open) element.showModal();
  }, []);
  const meta = [attachmentTypeLabel(file.contentType, file.filename), attachmentSizeLabel(file.sizeBytes)].filter(Boolean).join(" · ");
  return (
    <dialog
      ref={dialog}
      className={s.viewer}
      aria-labelledby={`viewer-${file.id}`}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className={s.viewerPanel}>
        <header className={s.viewerHead}>
          <div className={s.viewerTitle}>
            <h3 id={`viewer-${file.id}`}>{file.filename}</h3>
            {meta && <p>{meta}</p>}
          </div>
          <div className={s.viewerActions}>
            <a className={s.viewerDownload} href={attachmentUrl(file.id)}>Download</a>
            <button type="button" className={s.viewerClose} onClick={() => dialog.current?.close()}>Close</button>
          </div>
        </header>
        <div className={s.viewerBody}>
          {kind === "image" ? (
            // A private, short-lived storage link behind our own route: not for next/image.
            // eslint-disable-next-line @next/next/no-img-element
            <img className={s.viewerImage} src={attachmentUrl(file.id, true)} alt={file.filename} />
          ) : kind === "pdf" ? (
            <iframe className={s.viewerFrame} src={attachmentUrl(file.id, true)} title={file.filename} />
          ) : (
            <div className={s.viewerEmpty}>
              <p>Preview not available for this file type.</p>
              <a className={s.viewerDownload} href={attachmentUrl(file.id)}>Download {file.filename}</a>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** One tile per attachment (name, type, size). A tile opens the viewer; a
 * file the browser cannot preview also shows a Download action. */
export function AttachmentTiles({ files }: { files: ProgressAttachment[] }) {
  const [open, setOpen] = useState<ProgressAttachment | null>(null);
  return (
    <>
      <ul className={s.tiles}>
        {files.map((file) => {
          const kind = attachmentInlineKind(file.contentType);
          const meta = [attachmentTypeLabel(file.contentType, file.filename), attachmentSizeLabel(file.sizeBytes)].filter(Boolean).join(" · ");
          return (
            <li key={file.id} className={s.tile}>
              <button type="button" className={s.tileOpen} onClick={() => setOpen(file)} aria-label={`${kind ? "Preview" : "Open"} ${file.filename}`}>
                <span className={s.tileIcon} aria-hidden="true">{kind === "pdf" ? "PDF" : kind === "image" ? "IMG" : "FILE"}</span>
                <span className={s.tileText}>
                  <strong>{file.filename}</strong>
                  <small>{meta}</small>
                </span>
              </button>
              {!kind && <a className={s.tileDownload} href={attachmentUrl(file.id)}>Download</a>}
            </li>
          );
        })}
      </ul>
      {open && <AttachmentViewer key={open.id} file={open} onClose={() => setOpen(null)} />}
    </>
  );
}
