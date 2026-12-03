"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDownIcon, ArrowLeftIcon, BellOffIcon, BellRingIcon, ChevronUpIcon, InfoIcon, LoaderCircleIcon, PinIcon, TimerIcon, UsersIcon, XIcon } from "lucide-react";
import type { ConversationDetail, MessageView, ReactionKey, ThreadView } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle, SheetContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/app/empty-state";
import { PreviewSourceProvider, type PreviewSource } from "@/components/files/preview-source";
import { newClientId, type MajlisApi } from "./api";
import { PENDING_PREFIX } from "./message-bubble";

/** Smooth scrolling for arrivals, unless the reader prefers reduced motion. */
const glide = (): ScrollBehavior => (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
import { MAJLIS_READ_EVENT } from "./use-unread";
import { Composer } from "./composer";
import { MessageBubble, type BubbleActions } from "./message-bubble";
import { ReportDialog } from "./report-dialog";
import { KindIcon } from "./space-icon";

/* One conversation (a space, group or DM): pinned messages, the timeline with
 * day separators, sender grouping and a last-read divider, threads in a side
 * panel, and the composer. Short polling keeps it fresh every few seconds
 * while the tab is visible. Every write goes back through the server, which
 * re-checks the member's rights; the view then re-polls to show the result. */

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
const GROUP_GAP_MS = 5 * 60_000;

function dayLabel(iso: string, now: Date) {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return dayFmt.format(d);
}

/** Tell the nav badge (useMajlisUnread) that the read marker moved. */
function readDone() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MAJLIS_READ_EVENT));
}

function upsert(list: MessageView[], m: MessageView) {
  const i = list.findIndex((x) => x.id === m.id);
  if (i >= 0) {
    const next = list.slice();
    next[i] = m;
    return next;
  }
  return [...list, m].sort((a, b) => a.sequence - b.sequence);
}

type Props = {
  initial: ConversationDetail;
  api: MajlisApi;
  fileSource: PreviewSource;
  backHref: string;
  /** Where a DM's member card lives (the header links to it). */
  memberHref?: string | null;
  pollMs?: number;
  /** Open this thread on load (deep links and the design preview). */
  initialThread?: ThreadView | null;
  now?: Date;
};

export function ConversationView({ initial, api, fileSource, backHref, memberHref, pollMs = 4000, initialThread = null, now: fixedNow }: Props) {
  const [detail, setDetail] = React.useState(initial);
  const [messages, setMessages] = React.useState(initial.messages);
  const [pinned, setPinned] = React.useState(initial.pinned);
  const [hasEarlier, setHasEarlier] = React.useState(initial.hasEarlier);
  const [loadingEarlier, setLoadingEarlier] = React.useState(false);
  const [thread, setThread] = React.useState<ThreadView | null>(initialThread);
  const [threadLoading, setThreadLoading] = React.useState(false);
  const [details, setDetails] = React.useState(false);
  const [reporting, setReporting] = React.useState<MessageView | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [newBelow, setNewBelow] = React.useState(0);
  const [muted, setMuted] = React.useState(false);
  // The last-read divider stays where it was when the page opened.
  const [unreadFrom] = React.useState(initial.lastReadSequence);
  const since = React.useRef(initial.serverTime);
  const scroller = React.useRef<HTMLDivElement>(null);
  const nearBottom = React.useRef(true);
  const lastRead = React.useRef(initial.lastReadSequence);
  const now = fixedNow ?? new Date();

  const merge = React.useCallback(
    (changed: MessageView[]) => {
      if (!changed.length) return;
      setMessages((list) => {
        let next = list;
        const minSeq = list[0]?.sequence ?? 0;
        for (const m of changed) if (!m.parentId && (m.sequence >= minSeq || !list.length)) next = upsert(next, m);
        return next;
      });
      setPinned((list) => {
        let next = list;
        for (const m of changed) {
          if (m.parentId) continue;
          if (m.pinned) next = upsert(next, m);
          else next = next.filter((x) => x.id !== m.id);
        }
        return next;
      });
      setThread((t) => {
        if (!t) return t;
        let replies = t.replies;
        let parent = t.parent;
        for (const m of changed) {
          if (m.id === t.parent.id) parent = m;
          else if (m.parentId === t.parent.id) replies = upsert(replies, m);
        }
        return { ...t, parent, replies };
      });
    },
    [],
  );

  const poll = React.useCallback(async () => {
    const result = await api.poll(detail.id, since.current);
    if (!result) return;
    since.current = result.serverTime;
    const before = scroller.current?.scrollHeight ?? 0;
    const fresh = result.changed.filter((m) => !m.parentId && m.sequence > (messages[messages.length - 1]?.sequence ?? 0) && !m.mine).length;
    merge(result.changed);
    if (fresh && !nearBottom.current && before) setNewBelow((n) => n + fresh);
  }, [api, detail.id, merge, messages]);

  // Short polling while the tab is visible.
  React.useEffect(() => {
    if (!pollMs) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!document.hidden) await poll().catch(() => undefined);
      if (!stopped) timer = setTimeout(tick, pollMs);
    };
    timer = setTimeout(tick, pollMs);
    const wake = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [poll, pollMs]);

  // First paint: land on the last-read divider, else the newest message.
  React.useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const divider = el.querySelector<HTMLElement>("[data-unread-divider]");
    el.scrollTop = divider ? Math.max(0, divider.offsetTop - 96) : el.scrollHeight;
  }, []);

  // Follow new messages when already at the bottom.
  const lastSeq = messages[messages.length - 1]?.sequence ?? 0;
  React.useEffect(() => {
    const el = scroller.current;
    if (el && nearBottom.current) el.scrollTo({ top: el.scrollHeight, behavior: glide() });
  }, [lastSeq]);

  // Move the read marker when the newest message has been seen.
  React.useEffect(() => {
    if (!lastSeq || lastSeq <= lastRead.current || !nearBottom.current || (typeof document !== "undefined" && document.hidden)) return;
    lastRead.current = lastSeq;
    void api.read(detail.id, lastSeq).then(readDone);
  }, [api, detail.id, lastSeq, newBelow]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom.current && newBelow) {
      setNewBelow(0);
      if (lastSeq > lastRead.current) {
        lastRead.current = lastSeq;
        void api.read(detail.id, lastSeq).then(readDone);
      }
    }
  }

  async function loadEarlier() {
    if (!messages.length) return;
    setLoadingEarlier(true);
    const el = scroller.current;
    const height = el?.scrollHeight ?? 0;
    const page = await api.earlier(detail.id, messages[0].sequence);
    setLoadingEarlier(false);
    if (!page) return setNotice("Earlier messages couldn't load. Try again.");
    setMessages((list) => [...page.messages.filter((m) => !list.some((x) => x.id === m.id)), ...list]);
    setHasEarlier(page.hasEarlier);
    // Keep the reader's place.
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - height;
    });
  }

  async function openThread(id: string) {
    setThreadLoading(true);
    const data = await api.thread(id);
    setThreadLoading(false);
    if (data) setThread(data);
    else setNotice("That thread couldn't open.");
  }

  const after = async (result: { ok: boolean; error?: string }) => {
    if (!result.ok) {
      setNotice(result.error ?? "That didn't work.");
      return result.error ?? "That didn't work.";
    }
    await poll();
    return null;
  };

  function bubbleActions(m: MessageView): BubbleActions {
    return {
      onReact: (key: ReactionKey) => api.react(m.id, key).then(after),
      onReply: m.parentId ? undefined : () => void openThread(m.id),
      onEdit: async (body) => after(await api.edit(m.id, body)),
      onDelete: () => {
        if (window.confirm("Delete this message? It will show as deleted.")) void api.remove(m.id).then(after);
      },
      onPin: detail.canPin && !m.parentId ? (on) => void api.pin(m.id, on).then(after) : undefined,
      onReport: () => setReporting(m),
      onRemove: detail.canModerate ? () => window.confirm("Remove this message for everyone? Moderators can still see it.") && void api.moderate(m.id).then(after) : undefined,
    };
  }

  // Optimistic: the message appears at once (quietly marked as sending), the
  // server call runs, then the poll brings the real one and the placeholder
  // goes in the same render. On failure the placeholder is withdrawn and the
  // composer gets its text back with the reason.
  async function send(body: string, attachmentIds: string[], parentId: string | null = null) {
    const clientId = newClientId();
    const placeholder: MessageView = {
      id: `${PENDING_PREFIX}${clientId}`,
      sequence: Number.MAX_SAFE_INTEGER,
      parentId,
      author: { principalId: "", userId: null, name: "You", badge: null },
      mine: true,
      body,
      state: "ok",
      moderatorBody: null,
      createdAt: new Date().toISOString(),
      editedAt: null,
      pinned: false,
      replyCount: 0,
      lastReplyAt: null,
      reactions: [],
      attachments: [],
      reported: false,
    };
    const withdraw = () => {
      setMessages((list) => list.filter((m) => m.id !== placeholder.id));
      setThread((t) => (t ? { ...t, replies: t.replies.filter((m) => m.id !== placeholder.id) } : t));
    };
    if (parentId) setThread((t) => (t && t.parent.id === parentId ? { ...t, replies: [...t.replies, placeholder] } : t));
    else {
      nearBottom.current = true;
      setMessages((list) => [...list, placeholder]);
      requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: glide() }));
    }
    const result = await api.send({ conversationId: detail.id, body, parentId, attachmentIds, clientId });
    if (!result.ok) {
      withdraw();
      return result.error;
    }
    nearBottom.current = !parentId || nearBottom.current;
    await poll();
    withdraw();
    if (!parentId) requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: glide() }));
    return null;
  }

  // Timeline rows: day separators, the unread divider, grouped bubbles.
  let previous: MessageView | null = null;
  let dividerShown = false;
  const firstUnread = messages.find((m) => m.sequence > unreadFrom && !m.mine && m.state === "ok");
  const rows: React.ReactNode[] = [];
  for (const m of messages) {
    const day = dayLabel(m.createdAt, now);
    const newDay = !previous || dayLabel(previous.createdAt, now) !== day;
    if (newDay) {
      rows.push(
        <div key={`day-${m.id}`} className="my-4 flex justify-center" role="separator" aria-label={day}>
          <span className="rounded-full border border-border bg-background/95 px-3 py-1 text-xs font-semibold text-muted-foreground shadow-card backdrop-blur">{day}</span>
        </div>,
      );
    }
    const divider = !dividerShown && firstUnread?.id === m.id && unreadFrom > 0;
    if (divider) {
      dividerShown = true;
      rows.push(
        <div key="unread" data-unread-divider className="my-3 flex items-center gap-3" role="separator" aria-label="New messages">
          <span className="h-px flex-1 bg-live/60" />
          <span className="text-xs font-bold tracking-wide text-live uppercase">New</span>
          <span className="h-px flex-1 bg-live/60" />
        </div>,
      );
    }
    const grouped = Boolean(previous && !newDay && !divider && previous.author.principalId === m.author.principalId && Date.parse(m.createdAt) - Date.parse(previous.createdAt) < GROUP_GAP_MS && previous.state === "ok");
    rows.push(<MessageBubble key={m.id} message={m} grouped={grouped} actions={bubbleActions(m)} />);
    previous = m;
  }

  const placeholder = detail.kind === "dm" ? `Message ${detail.title}` : detail.kind === "barakah" ? "Share a win…" : detail.kind === "salam" ? "Say salām and introduce yourself…" : `Message ${detail.title}`;
  const empty =
    detail.kind === "salam" ? "No introductions yet. Be the first to say salām."
    : detail.kind === "barakah" ? "No wins shared yet. What went well for you this week?"
    : detail.kind === "noticeboard" ? "No notices yet. News from the team will appear here."
    : detail.kind === "dm" ? `This is the start of your conversation with ${detail.title}.`
    : "No messages yet. Start the conversation.";

  return (
    <PreviewSourceProvider value={fileSource}>
      <div className="flex h-full min-h-0">
        <section aria-labelledby="conversation-title" className={cn("flex min-w-0 flex-1 flex-col", thread && "hidden xl:flex")}>
          <header className="flex min-h-16 items-center gap-2 border-b border-border px-3 sm:px-5">
            <Button asChild variant="ghost" size="icon" className="lg:hidden">
              <Link href={backHref} aria-label="All conversations">
                <ArrowLeftIcon className="size-5" aria-hidden="true" />
              </Link>
            </Button>
            <KindIcon kind={detail.kind} name={detail.title} />
            <div className="min-w-0 flex-1">
              <h1 id="conversation-title" className="truncate text-lg font-semibold">
                {detail.kind === "dm" && memberHref ? (
                  <Link href={memberHref} className="hover:underline">
                    {detail.title}
                  </Link>
                ) : (
                  detail.title
                )}
              </h1>
              <p className="truncate text-sm text-muted-foreground">
                {detail.kind === "dm" ? "Direct message" : detail.description}
                {detail.slowModeSeconds ? ` · Slow mode ${detail.slowModeSeconds}s` : ""}
              </p>
            </div>
            {detail.kind === "group" && detail.memberCount != null && (
              <Badge tone="outline" className="hidden sm:inline-flex">
                <UsersIcon aria-hidden="true" /> {detail.memberCount}
              </Badge>
            )}
            <Button variant="ghost" size="icon" aria-label="Conversation details" onClick={() => setDetails(true)}>
              <InfoIcon className="size-5" aria-hidden="true" />
            </Button>
          </header>

          {pinned.length > 0 && (
            <div className="flex items-center gap-2 border-b border-border bg-gold-soft/40 px-4 py-2 sm:px-5">
              <PinIcon className="size-4 shrink-0 text-gold" aria-hidden="true" />
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-semibold">{pinned[0].author.name}:</span> {pinned[0].body}
              </p>
              {pinned.length > 1 && (
                <button type="button" onClick={() => setDetails(true)} className="shrink-0 rounded-full px-2 text-sm font-semibold text-primary hover:underline">
                  +{pinned.length - 1} more
                </button>
              )}
            </div>
          )}

          <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 sm:px-5" aria-live="polite" aria-relevant="additions">
            {hasEarlier && (
              <div className="flex justify-center pt-4">
                <Button variant="secondary" size="sm" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
                  {loadingEarlier ? <LoaderCircleIcon className="animate-spin" aria-hidden="true" /> : <ChevronUpIcon aria-hidden="true" />} Earlier messages
                </Button>
              </div>
            )}
            {messages.length ? rows : <EmptyState illustration="conversation" title={empty} className="h-full" />}
          </div>

          {newBelow > 0 && (
            <div className="pointer-events-none relative">
              <button
                type="button"
                onClick={() => {
                  const el = scroller.current;
                  if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
                  setNewBelow(0);
                }}
                className="pointer-events-auto absolute -top-14 left-1/2 flex h-10 -translate-x-1/2 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-card"
              >
                <ArrowDownIcon className="size-4" aria-hidden="true" /> {newBelow} new {newBelow === 1 ? "message" : "messages"}
              </button>
            </div>
          )}

          <div className="border-t border-border px-3 pt-3 pb-3 sm:px-5">
            {notice && (
              <p role="status" className="mb-2 flex items-center justify-between gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
                {notice}
                <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="inline-flex size-7 items-center justify-center rounded-full hover:bg-background/40">
                  <XIcon className="size-4" aria-hidden="true" />
                </button>
              </p>
            )}
            {!detail.joined ? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-3 text-center sm:flex-row sm:justify-between sm:text-left">
                <p className="text-sm text-muted-foreground">You’re reading as a guest. Join this group to post and get updates.</p>
                <Button
                  size="sm"
                  onClick={async () => {
                    const result = await api.join(detail.id, true);
                    if (result.ok) setDetail((d) => ({ ...d, joined: true, canPost: true, postNote: null, memberCount: (d.memberCount ?? 0) + 1 }));
                    else setNotice(result.error);
                  }}
                >
                  Join group
                </Button>
              </div>
            ) : (
              <Composer placeholder={placeholder} disabledNote={detail.canPost ? null : detail.postNote} onSend={(body, files) => send(body, files)} onUpload={(file) => api.upload(detail.id, file)} />
            )}
          </div>
        </section>

        {(thread || threadLoading) && (
          <aside aria-label="Thread" className="flex w-full min-w-0 flex-col border-border xl:w-[26rem] xl:shrink-0 xl:border-l">
            <header className="flex min-h-16 items-center gap-2 border-b border-border px-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold">Thread</h2>
                <p className="truncate text-sm text-muted-foreground">{detail.title}</p>
              </div>
              <Button variant="ghost" size="icon" aria-label="Close thread" onClick={() => setThread(null)}>
                <XIcon className="size-5" aria-hidden="true" />
              </Button>
            </header>
            {thread ? (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 sm:px-5">
                  <MessageBubble message={thread.parent} grouped={false} actions={bubbleActions(thread.parent)} inThread />
                  <div className="my-3 flex items-center gap-3" role="separator">
                    <span className="text-xs font-semibold text-muted-foreground">
                      {thread.replies.length} {thread.replies.length === 1 ? "reply" : "replies"}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                  {thread.replies.map((r, i) => {
                    const prev = thread.replies[i - 1];
                    const grouped = Boolean(prev && prev.author.principalId === r.author.principalId && Date.parse(r.createdAt) - Date.parse(prev.createdAt) < GROUP_GAP_MS && prev.state === "ok");
                    return <MessageBubble key={r.id} message={r} grouped={grouped} actions={bubbleActions(r)} inThread />;
                  })}
                </div>
                <div className="border-t border-border px-3 py-3 sm:px-5">
                  {thread.parent.state !== "ok" ? (
                    <p className="text-center text-sm text-muted-foreground">This thread is closed.</p>
                  ) : (
                    <Composer compact placeholder="Reply in thread…" disabledNote={detail.joined && detail.canPost ? null : (detail.postNote ?? "Join this group to reply.")} onSend={(body, files) => send(body, files, thread.parent.id)} onUpload={(file) => api.upload(detail.id, file)} />
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <LoaderCircleIcon className="size-6 animate-spin text-muted-foreground" aria-label="Loading thread" />
              </div>
            )}
          </aside>
        )}
      </div>

      <Dialog open={details} onOpenChange={setDetails}>
        <SheetContent className="mx-auto max-w-xl sm:rounded-xl sm:border sm:mb-6">
          <div className="flex items-center gap-3">
            <KindIcon kind={detail.kind} name={detail.title} />
            <div className="min-w-0">
              <DialogTitle className="truncate">{detail.title}</DialogTitle>
              <DialogDescription>{detail.kind === "dm" ? "Direct message" : (detail.description ?? "A Majlis space")}</DialogDescription>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={async () => {
                const result = await api.mute(detail.id, muted ? null : 24 * 7);
                if (result.ok) setMuted(!muted);
              }}
            >
              {muted ? <BellRingIcon aria-hidden="true" /> : <BellOffIcon aria-hidden="true" />} {muted ? "Unmute" : "Mute for a week"}
            </Button>
            {detail.kind === "group" && detail.joined && (
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  const result = await api.join(detail.id, false);
                  if (result.ok) {
                    setDetail((d) => ({ ...d, joined: false, canPost: false, memberCount: Math.max(0, (d.memberCount ?? 1) - 1) }));
                    setDetails(false);
                  }
                }}
              >
                Leave group
              </Button>
            )}
            {memberHref && (
              <Button asChild variant="secondary" size="sm">
                <Link href={memberHref}>View profile</Link>
              </Button>
            )}
          </div>
          {detail.canModerate && detail.kind !== "dm" && (
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm font-semibold">
              <span className="flex items-center gap-2">
                <TimerIcon className="size-4 text-muted-foreground" aria-hidden="true" /> Slow mode
              </span>
              <select
                className="h-11 rounded-md border border-input bg-background px-3 text-base font-normal"
                value={detail.slowModeSeconds ?? 0}
                onChange={async (e) => {
                  const seconds = Number(e.target.value);
                  const result = await api.slowMode(detail.id, seconds);
                  if (result.ok) setDetail((d) => ({ ...d, slowModeSeconds: seconds || null }));
                  else setNotice(result.error);
                }}
              >
                <option value={0}>Off</option>
                <option value={10}>10 seconds</option>
                <option value={30}>30 seconds</option>
                <option value={60}>1 minute</option>
                <option value={300}>5 minutes</option>
              </select>
            </label>
          )}
          <section aria-labelledby="pinned-title" className="flex flex-col gap-2">
            <h3 id="pinned-title" className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <PinIcon className="size-4" aria-hidden="true" /> Pinned
            </h3>
            {pinned.length ? (
              <ul className="flex flex-col gap-2">
                {pinned.map((p) => (
                  <li key={p.id} className="rounded-lg border border-border bg-card p-3 text-sm">
                    <p className="font-semibold">{p.author.name}</p>
                    <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">{p.body}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing pinned yet.</p>
            )}
          </section>
        </SheetContent>
      </Dialog>

      <ReportDialog
        open={Boolean(reporting)}
        onOpenChange={(open) => !open && setReporting(null)}
        author={reporting?.author.name ?? "this member"}
        onSubmit={async (reason, note) => {
          if (!reporting) return null;
          const result = await api.report(reporting.id, reason, note);
          if (!result.ok) return result.error;
          await poll();
          return null;
        }}
      />
    </PreviewSourceProvider>
  );
}
