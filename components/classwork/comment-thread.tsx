"use client";

import * as React from "react";
import { BookmarkPlusIcon, EyeOffIcon, LockIcon, SendIcon } from "lucide-react";
import type { ReviewComment } from "@/lib/classwork/review";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

/* The private per-student feedback thread. Staff see everything, including
 * staff-only notes and whether a comment has reached the student yet. A
 * student sees their own messages and released feedback only (filtered on the
 * server). The comment bank inserts canned feedback; staff can save their own. */

const timeFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function CommentThread({
  comments,
  audioHref,
  staff,
  bank = [],
  onSend,
  onSaveToBank,
  placeholder,
  readOnly = false,
}: {
  comments: ReviewComment[];
  audioHref: (commentId: string) => string;
  staff: boolean;
  bank?: { id: string; body: string; own: boolean }[];
  onSend: (body: string, isPrivate: boolean) => Promise<boolean>;
  onSaveToBank?: (body: string) => Promise<boolean>;
  placeholder?: string;
  /** Show the thread without a composer (a sponsor's read-only view). */
  readOnly?: boolean;
}) {
  const [body, setBody] = React.useState("");
  // Optimistic: a sent comment shows at once (marked as sending) and the
  // parent's refreshed submission replaces it when the server answers.
  const [shown, addPending] = React.useOptimistic(comments, (list: ReviewComment[], c: ReviewComment) => [...list, c]);
  const [, startSending] = React.useTransition();
  const [isPrivate, setPrivate] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const list = React.useRef<HTMLOListElement>(null);

  // Keep the newest message in view by scrolling the thread itself, never the page.
  React.useEffect(() => {
    const el = list.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [shown.length]);

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    const text = body.trim();
    if (!text) return;
    const priv = staff && isPrivate;
    setBusy(true);
    setBody("");
    setPrivate(false);
    startSending(async () => {
      addPending({ id: `pending:${Date.now()}`, authorRole: staff ? "STAFF" : "STUDENT", authorName: "You", mine: true, body: text, isPrivate: priv, hasAudio: false, audioDurationMs: null, visible: !staff, createdAt: new Date().toISOString() });
      const ok = await onSend(text, priv);
      if (!ok) {
        setBody(text);
        setPrivate(priv);
      }
      setBusy(false);
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {shown.length ? (
        <ol ref={list} className="flex max-h-80 flex-col gap-3 overflow-y-auto pr-1" aria-label="Feedback thread">
          {shown.map((c) => {
            const fromStudent = c.authorRole === "STUDENT";
            const sending = c.id.startsWith("pending:");
            return (
              <li
                key={c.id}
                aria-busy={sending || undefined}
                className={cn("flex flex-col gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300", fromStudent !== staff ? "items-start" : "items-end", sending && "opacity-70")}
              >
                <div
                  className={cn(
                    "max-w-[92%] rounded-lg px-3 py-2 text-sm",
                    c.isPrivate ? "border border-dashed border-warning/50 bg-warning-soft" : fromStudent ? "bg-muted" : "bg-brand-soft text-accent-foreground",
                  )}
                >
                  {c.body && <p className="whitespace-pre-wrap">{c.body}</p>}
                  {c.hasAudio && (
                    <audio controls preload="none" src={audioHref(c.id)} className="mt-1 h-9 w-60 max-w-full">
                      Your browser cannot play this voice note.
                    </audio>
                  )}
                </div>
                <p className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-muted-foreground">
                  <span>{c.mine ? "You" : c.authorName}</span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={c.createdAt}>{timeFmt.format(new Date(c.createdAt))}</time>
                  {c.hasAudio && c.audioDurationMs ? <span>· {Math.round(c.audioDurationMs / 1000)} s voice note</span> : null}
                  {staff && c.isPrivate && (
                    <Badge tone="warning" className="text-xs">
                      <LockIcon aria-hidden="true" /> Staff only
                    </Badge>
                  )}
                  {staff && !c.isPrivate && !fromStudent && !c.visible && (
                    <Badge tone="outline" className="text-xs">
                      <EyeOffIcon aria-hidden="true" /> Sent on return
                    </Badge>
                  )}
                </p>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="rounded-lg bg-muted px-3 py-4 text-center text-sm text-muted-foreground">{staff ? "No comments yet. Start with a kind word." : "No messages yet."}</p>
      )}
      {!readOnly && (
      <>

      {staff && bank.length > 0 && (
        <div>
          <p className="mb-1.5 text-sm font-semibold text-muted-foreground">Quick comments</p>
          <div className="flex flex-wrap gap-1.5">
            {bank.slice(0, 8).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setBody((current) => (current ? `${current.trimEnd()} ${item.body}` : item.body));
                  field.current?.focus();
                }}
                className="min-h-9 rounded-full border border-border bg-card px-3 text-left text-sm transition-colors duration-150 hover:border-primary hover:bg-accent"
              >
                {item.body}
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={send} className="flex flex-col gap-2">
        <label htmlFor="thread-body" className="sr-only">
          {staff ? "Write feedback" : "Write a reply"}
        </label>
        <textarea
          id="thread-body"
          ref={field}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
          maxLength={5000}
          placeholder={placeholder ?? (staff ? "Write feedback for the student…" : "Write a reply to your teacher…")}
          className="w-full rounded-md border border-input bg-background p-3 text-base"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {staff ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} className="size-4 accent-[var(--primary)]" />
              Staff-only note
            </label>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            {staff && onSaveToBank && body.trim() && (
              <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => void onSaveToBank(body.trim())}>
                <BookmarkPlusIcon aria-hidden="true" /> Save as quick comment
              </Button>
            )}
            <Button type="submit" size="sm" className="min-h-11" disabled={busy || !body.trim()}>
              <SendIcon aria-hidden="true" /> {staff && isPrivate ? "Save note" : "Send"}
            </Button>
          </div>
        </div>
      </form>
      </>
      )}
    </div>
  );
}
