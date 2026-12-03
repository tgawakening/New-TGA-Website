"use client";

import * as React from "react";
import { ArrowUpIcon, LoaderCircleIcon, PaperclipIcon, XIcon } from "lucide-react";
import { MESSAGE_MAX, type AttachmentView } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/* Write a message: Enter sends, Shift+Enter starts a new line. The box clears
 * the moment you send (the message is already in the timeline, and the
 * timeline handles delivery and retries), so you can keep typing. Files upload
 * as soon as they are chosen and go with the next message. An unsent draft is
 * kept per conversation for this browser tab. When posting is closed the
 * composer says why instead. */

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx";

type Slot = AttachmentView | { pending: string; name: string };

function loadDraft(key: string | undefined) {
  if (!key || typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(`majlis:draft:${key}`) ?? "";
  } catch {
    return "";
  }
}

export function Composer({
  placeholder,
  disabledNote,
  onSend,
  onUpload,
  compact = false,
  autoFocus = false,
  draftKey,
  seed,
  suggestions,
}: {
  placeholder: string;
  disabledNote: string | null;
  onSend: (body: string, files: AttachmentView[]) => void;
  onUpload: ((file: File) => Promise<{ ok: true; data: AttachmentView } | { ok: false; error: string }>) | null;
  compact?: boolean;
  autoFocus?: boolean;
  /** Keeps an unsent draft for this conversation (or thread). */
  draftKey?: string;
  /** Put text (and files) back in the box, e.g. to edit a message that didn't send. */
  seed?: { text: string; files: AttachmentView[]; n: number } | null;
  /** One-tap openers, shown while the conversation is empty. */
  suggestions?: string[];
}) {
  const [body, setBody] = React.useState("");
  const [files, setFiles] = React.useState<Slot[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const uploading = files.some((f) => "pending" in f);
  const ready = files.filter((f): f is AttachmentView => !("pending" in f));
  const canSend = !uploading && (Boolean(body.trim()) || ready.length > 0);
  const id = compact ? "thread-composer" : "composer";

  // Restore this conversation's draft after mount (sessionStorage is client-only).
  React.useEffect(() => {
    const saved = loadDraft(draftKey);
    if (saved) setBody(saved);
  }, [draftKey]);

  // Remember the draft as it's typed.
  React.useEffect(() => {
    if (!draftKey) return;
    const t = setTimeout(() => {
      try {
        if (body) window.sessionStorage.setItem(`majlis:draft:${draftKey}`, body);
        else window.sessionStorage.removeItem(`majlis:draft:${draftKey}`);
      } catch {
        /* storage full or blocked: the draft just isn't kept */
      }
    }, 250);
    return () => clearTimeout(t);
  }, [body, draftKey]);

  React.useEffect(() => {
    if (!seed) return;
    setBody(seed.text);
    setFiles(seed.files);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [seed]);

  // Grow with the text, up to a few lines.
  React.useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, compact ? 140 : 200)}px`;
  }, [body, compact]);

  if (disabledNote) {
    return (
      <p className="rounded-2xl border border-dashed border-border bg-muted/50 px-4 py-3 text-center text-sm text-muted-foreground" role="note">
        {disabledNote}
      </p>
    );
  }

  function send() {
    if (!canSend) return;
    setError(null);
    onSend(body, ready);
    setBody("");
    setFiles([]);
    input.current?.focus();
  }

  async function attach(list: FileList | null) {
    if (!list || !onUpload) return;
    for (const file of Array.from(list).slice(0, 5 - files.length)) {
      const key = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setFiles((f) => [...f, { pending: key, name: file.name }]);
      const result = await onUpload(file);
      setFiles((f) => f.flatMap((x) => ("pending" in x && x.pending === key ? (result.ok ? [result.data] : []) : [x])));
      if (!result.ok) setError(result.error);
    }
    if (picker.current) picker.current.value = "";
  }

  const near = body.length > MESSAGE_MAX - 400;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {suggestions && suggestions.length > 0 && !body && !files.length && (
        <div className="flex flex-wrap gap-2 motion-safe:animate-in motion-safe:fade-in-0" aria-label="Suggestions">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => onSend(s, [])} className="inline-flex min-h-9 items-center rounded-full border border-border bg-card px-3.5 text-sm font-medium shadow-card transition-[background-color,transform] duration-150 hover:bg-accent active:scale-[0.97]">
              {s}
            </button>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Files to send">
          {files.map((f, i) =>
            "pending" in f ? (
              <li key={f.pending} className="flex h-9 max-w-64 items-center gap-2 rounded-full border border-border bg-card px-3 text-sm text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95">
                <LoaderCircleIcon className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                <span className="truncate">{f.name}</span>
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
        <p role="alert" className="flex items-center justify-between gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
          {error}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-background/40">
            <XIcon className="size-3.5" aria-hidden="true" />
          </button>
        </p>
      )}
      <div className="flex items-end gap-1.5 rounded-[1.6rem] border border-input bg-card p-1.5 shadow-card transition-[box-shadow,border-color] duration-200 focus-within:border-ring/60 focus-within:ring-[3px] focus-within:ring-ring/20">
        {onUpload && (
          <>
            <input ref={picker} type="file" accept={ACCEPT} multiple className="sr-only" tabIndex={-1} onChange={(e) => void attach(e.target.files)} aria-hidden="true" />
            <Button type="button" variant="ghost" size="icon" className="rounded-full text-muted-foreground" aria-label="Attach a file" onClick={() => picker.current?.click()} disabled={files.length >= 5}>
              <PaperclipIcon className="size-5" aria-hidden="true" />
            </Button>
          </>
        )}
        <label className="sr-only" htmlFor={id}>
          {placeholder}
        </label>
        <textarea
          id={id}
          ref={input}
          value={body}
          autoFocus={autoFocus}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={placeholder}
          rows={1}
          maxLength={MESSAGE_MAX}
          enterKeyHint="send"
          className={cn("min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base leading-6 outline-none placeholder:text-muted-foreground", onUpload ? "px-1" : "px-3")}
        />
        {near && (
          <span className={cn("self-center px-1 text-xs tabular-nums", body.length >= MESSAGE_MAX ? "text-warning" : "text-muted-foreground")} aria-live="polite">
            {MESSAGE_MAX - body.length}
          </span>
        )}
        <button
          type="submit"
          aria-label="Send"
          disabled={!canSend}
          className={cn(
            "inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,color,transform,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:ring-[3px] focus-visible:ring-ring/40",
            canSend ? "scale-100 bg-primary text-primary-foreground hover:brightness-110 active:scale-90" : "scale-90 bg-muted text-muted-foreground opacity-70",
          )}
        >
          {uploading ? <LoaderCircleIcon className="size-5 animate-spin" aria-hidden="true" /> : <ArrowUpIcon className="size-5" strokeWidth={2.5} aria-hidden="true" />}
        </button>
      </div>
    </form>
  );
}
