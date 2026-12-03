"use client";

import * as React from "react";
import { LoaderCircleIcon, PaperclipIcon, SendHorizontalIcon, XIcon } from "lucide-react";
import type { AttachmentView } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/* Write a message: Enter sends, Shift+Enter starts a new line. Files upload
 * as soon as they are chosen and go with the next message. When posting is
 * closed the composer says why instead. */

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx";

export function Composer({
  placeholder,
  disabledNote,
  onSend,
  onUpload,
  compact = false,
  autoFocus = false,
}: {
  placeholder: string;
  disabledNote: string | null;
  onSend: (body: string, attachmentIds: string[]) => Promise<string | null>;
  onUpload: ((file: File) => Promise<{ ok: true; data: AttachmentView } | { ok: false; error: string }>) | null;
  compact?: boolean;
  autoFocus?: boolean;
}) {
  const [body, setBody] = React.useState("");
  const [files, setFiles] = React.useState<(AttachmentView | { pending: string })[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const uploading = files.some((f) => "pending" in f);
  const ready = files.filter((f): f is AttachmentView => !("pending" in f));

  // Grow with the text, up to a few lines.
  React.useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, compact ? 140 : 200)}px`;
  }, [body, compact]);

  if (disabledNote) {
    return (
      <p className="rounded-lg border border-dashed border-border bg-muted/50 px-4 py-3 text-center text-sm text-muted-foreground" role="note">
        {disabledNote}
      </p>
    );
  }

  async function send() {
    if (sending || uploading || (!body.trim() && !ready.length)) return;
    // Optimistic: the box clears at once (the message is already on screen);
    // if the send fails, the text and files come back with the reason.
    const draft = { body, files };
    setSending(true);
    setError(null);
    setBody("");
    setFiles([]);
    input.current?.focus();
    const problem = await onSend(draft.body, ready.map((f) => f.id));
    setSending(false);
    if (problem) {
      setError(problem);
      setBody(draft.body);
      setFiles(draft.files);
    }
  }

  async function attach(list: FileList | null) {
    if (!list || !onUpload) return;
    for (const file of Array.from(list).slice(0, 5 - files.length)) {
      const key = `${file.name}-${Date.now()}`;
      setFiles((f) => [...f, { pending: key }]);
      const result = await onUpload(file);
      setFiles((f) => f.flatMap((x) => ("pending" in x && x.pending === key ? (result.ok ? [result.data] : []) : [x])));
      if (!result.ok) setError(result.error);
    }
    if (picker.current) picker.current.value = "";
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Files to send">
          {files.map((f, i) =>
            "pending" in f ? (
              <li key={f.pending} className="flex h-9 items-center gap-2 rounded-full border border-border bg-card px-3 text-sm text-muted-foreground">
                <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" /> Uploading…
              </li>
            ) : (
              <li key={f.id} className="flex h-9 max-w-64 items-center gap-1 rounded-full border border-border bg-card pr-1 pl-3 text-sm">
                <span className="truncate">{f.filename}</span>
                <button type="button" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} aria-label={`Remove ${f.filename}`} className="inline-flex size-7 items-center justify-center rounded-full hover:bg-accent">
                  <XIcon className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
          {error}
        </p>
      )}
      <div className="flex items-end gap-2 rounded-2xl border border-input bg-card p-1.5 shadow-card focus-within:ring-[3px] focus-within:ring-ring/30">
        {onUpload && (
          <>
            <input ref={picker} type="file" accept={ACCEPT} multiple className="sr-only" tabIndex={-1} onChange={(e) => void attach(e.target.files)} aria-hidden="true" />
            <Button type="button" variant="ghost" size="icon" aria-label="Attach a file" onClick={() => picker.current?.click()} disabled={files.length >= 5}>
              <PaperclipIcon className="size-5" aria-hidden="true" />
            </Button>
          </>
        )}
        <label className="sr-only" htmlFor={compact ? "thread-composer" : "composer"}>
          {placeholder}
        </label>
        <textarea
          id={compact ? "thread-composer" : "composer"}
          ref={input}
          value={body}
          autoFocus={autoFocus}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={placeholder}
          rows={1}
          maxLength={4000}
          className={cn("min-h-11 flex-1 resize-none bg-transparent px-2 py-2.5 text-base outline-none placeholder:text-muted-foreground")}
        />
        <Button type="submit" size="icon" aria-label="Send" disabled={sending || uploading || (!body.trim() && !ready.length)}>
          {sending ? <LoaderCircleIcon className="size-5 animate-spin" aria-hidden="true" /> : <SendHorizontalIcon className="size-5" aria-hidden="true" />}
        </Button>
      </div>
    </form>
  );
}
