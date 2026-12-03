"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDownIcon, ArrowLeftIcon, BellOffIcon, BellRingIcon, ChevronUpIcon, InfoIcon, LoaderCircleIcon, PinIcon, TimerIcon, UsersIcon, XIcon } from "lucide-react";
import type { AttachmentView, ConversationDetail, MessageView, ReactionKey, ThreadView } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle, SheetContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/app/empty-state";
import { PreviewSourceProvider, type PreviewSource } from "@/components/files/preview-source";
import { newClientId, type MajlisApi } from "./api";
import { Composer } from "./composer";
import { MessageBubble, PENDING_PREFIX, type BubbleActions, type Delivery } from "./message-bubble";
import { ReportDialog } from "./report-dialog";
import { KindIcon } from "./space-icon";
import { dayLabel, sameDay, useTimeZone } from "./time";
import { MAJLIS_READ_EVENT } from "./use-unread";

/* One conversation (a space, group or DM): pinned messages, the timeline in
 * day sections, sender grouping and a last-read divider, threads in a side
 * panel, and the composer. Short polling keeps it fresh every few seconds
 * while the tab is visible. Every write goes back through the server, which
 * re-checks the member's rights; the view then re-polls to show the result.
 *
 * Sending feels instant: your message goes into a local outbox and onto the
 * screen at once (clock), is delivered in order in the background (tick once
 * the server has it), and is swapped for the server's copy when the poll
 * brings it, under the same React key so nothing flickers or re-animates. If
 * delivery fails it stays put, marked, with Retry / Edit / Discard. Retrying
 * reuses the same client id, which the server de-duplicates, so a retry after
 * a timeout can never post twice. */

/** Smooth scrolling for arrivals, unless the reader prefers reduced motion. */
const glide = (): ScrollBehavior => (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

const GROUP_GAP_MS = 5 * 60_000;
/** After this long without an answer a send is shown as failed (a late success still lands). */
const SEND_TIMEOUT_MS = 20_000;
const OFFLINE = "You seem to be offline.";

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

/** Who wrote it, for grouping: your outbox entries carry no principal id yet. */
const sender = (m: MessageView) => (m.mine ? "me" : m.author.principalId);
const groupedWith = (prev: MessageView | null | undefined, m: MessageView) =>
  Boolean(prev && sender(prev) === sender(m) && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < GROUP_GAP_MS && prev.state === "ok");

type Outgoing = {
  clientId: string;
  body: string;
  files: AttachmentView[];
  parentId: string | null;
  createdAt: string;
  status: Delivery["status"];
  error: string | null;
  /** The server's id once it has the message. */
  sentId: string | null;
};

function outgoingView(o: Outgoing): MessageView {
  return {
    id: `${PENDING_PREFIX}${o.clientId}`,
    sequence: Number.MAX_SAFE_INTEGER,
    parentId: o.parentId,
    author: { principalId: "", userId: null, name: "You", badge: null },
    mine: true,
    body: o.body.trim() || null,
    state: "ok",
    moderatorBody: null,
    createdAt: o.createdAt,
    editedAt: null,
    pinned: false,
    replyCount: 0,
    lastReplyAt: null,
    reactions: [],
    attachments: o.files,
    reported: false,
  };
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
  const tz = useTimeZone();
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
  const [away, setAway] = React.useState(false);
  const [muted, setMuted] = React.useState(false);
  const [outbox, setOutbox] = React.useState<Outgoing[]>([]);
  const [seedMain, setSeedMain] = React.useState<{ text: string; files: AttachmentView[]; n: number } | null>(null);
  const [seedThread, setSeedThread] = React.useState<{ text: string; files: AttachmentView[]; n: number } | null>(null);
  // The last-read divider stays where it was when the page opened.
  const [unreadFrom] = React.useState(initial.lastReadSequence);
  const since = React.useRef(initial.serverTime);
  const scroller = React.useRef<HTMLDivElement>(null);
  const threadScroller = React.useRef<HTMLDivElement>(null);
  const nearBottom = React.useRef(true);
  const lastRead = React.useRef(initial.lastReadSequence);
  /** Messages that were already there when they first came into view: these never animate in. */
  const [settled, setSettled] = React.useState(() => new Set([...initial.messages.map((m) => m.id), ...(initialThread ? [initialThread.parent.id, ...initialThread.replies.map((r) => r.id)] : [])]));
  const settle = (ids: string[]) => setSettled((s) => new Set([...s, ...ids]));
  /** Server id → client id, so a confirmed message keeps its outbox key. */
  const [keyOf, setKeyOf] = React.useState<ReadonlyMap<string, string>>(() => new Map());
  const queue = React.useRef<Promise<unknown>>(Promise.resolve());
  const now = fixedNow ?? new Date();
  const direct = detail.kind === "dm";

  const merge = React.useCallback((changed: MessageView[]) => {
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
  }, []);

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

  const toBottom = React.useCallback((behavior: ScrollBehavior = glide()) => {
    requestAnimationFrame(() => {
      const el = scroller.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior });
    });
  }, []);

  // Follow new messages when already at the bottom.
  const lastSeq = messages[messages.length - 1]?.sequence ?? 0;
  React.useEffect(() => {
    if (nearBottom.current) toBottom();
  }, [lastSeq, toBottom]);

  // A delivery state change (a failure row appearing) shouldn't push your newest message out of view.
  const outboxShape = outbox.map((o) => `${o.clientId}:${o.status}`).join();
  React.useEffect(() => {
    if (outboxShape && nearBottom.current) toBottom();
  }, [outboxShape, toBottom]);

  // Keep the thread pinned to its newest reply.
  const threadSize = (thread?.replies.length ?? 0) + outbox.filter((o) => o.parentId && o.parentId === thread?.parent.id).length;
  React.useEffect(() => {
    const el = threadScroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: glide() });
  }, [threadSize]);

  // Move the read marker when the newest message has been seen.
  React.useEffect(() => {
    if (!lastSeq || lastSeq <= lastRead.current || !nearBottom.current || (typeof document !== "undefined" && document.hidden)) return;
    lastRead.current = lastSeq;
    void api.read(detail.id, lastSeq).then(readDone);
  }, [api, detail.id, lastSeq, newBelow]);

  // Drop outbox entries once their server copy is on screen.
  const present = React.useMemo(() => new Set([...messages.map((m) => m.id), ...(thread?.replies.map((r) => r.id) ?? [])]), [messages, thread]);
  React.useEffect(() => {
    if (outbox.some((o) => o.sentId && present.has(o.sentId))) setOutbox((list) => list.filter((o) => !(o.sentId && present.has(o.sentId))));
  }, [outbox, present]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottom.current = gap < 120;
    setAway(gap > 320);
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
    settle(page.messages.map((m) => m.id));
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
    if (!data) return setNotice("That thread couldn't open.");
    settle([data.parent.id, ...data.replies.map((r) => r.id)]);
    setThread(data);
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

  /* ---------- the outbox ---------- */

  const patch = (clientId: string, change: Partial<Outgoing>) => setOutbox((list) => list.map((o) => (o.clientId === clientId ? { ...o, ...change } : o)));

  function deliver(o: Outgoing) {
    queue.current = queue.current.then(async () => {
      patch(o.clientId, { status: "sending", error: null });
      const call = api.send({ conversationId: detail.id, body: o.body, parentId: o.parentId, attachmentIds: o.files.map((f) => f.id), clientId: o.clientId }).catch(() => ({ ok: false as const, error: OFFLINE }));
      // A success always wins, even one that arrives after the timeout.
      void call.then((r) => {
        if (!r.ok) return;
        setKeyOf((map) => new Map(map).set(r.data, o.clientId));
        patch(o.clientId, { status: "sent", error: null, sentId: r.data });
        void poll().catch(() => undefined);
      });
      const result = await Promise.race([call, new Promise<{ ok: false; error: string }>((resolve) => setTimeout(() => resolve({ ok: false, error: "This is taking a while. Check your connection." }), SEND_TIMEOUT_MS))]);
      if (!result.ok) setOutbox((list) => list.map((x) => (x.clientId === o.clientId && x.status !== "sent" ? { ...x, status: "failed", error: result.error } : x)));
    });
  }

  function send(body: string, files: AttachmentView[], parentId: string | null = null) {
    const o: Outgoing = { clientId: newClientId(), body, files, parentId, createdAt: new Date().toISOString(), status: "sending", error: null, sentId: null };
    setOutbox((list) => [...list, o]);
    if (!parentId) {
      nearBottom.current = true;
      setNewBelow(0);
      toBottom();
    }
    deliver(o);
  }

  function deliveryFor(o: Outgoing): Delivery {
    return {
      status: o.status,
      error: o.error,
      onRetry: () => deliver(o),
      onEditFailed: () => {
        setOutbox((list) => list.filter((x) => x.clientId !== o.clientId));
        const seed = { text: o.body, files: o.files, n: Date.now() };
        if (o.parentId) setSeedThread(seed);
        else setSeedMain(seed);
      },
      onDiscard: () => setOutbox((list) => list.filter((x) => x.clientId !== o.clientId)),
    };
  }

  const keyFor = (m: MessageView) => {
    const c = keyOf.get(m.id);
    return c ? `c:${c}` : m.id;
  };
  const enterFor = (m: MessageView) => !settled.has(m.id);
  const waiting = outbox.filter((o) => !(o.sentId && present.has(o.sentId)));
  const mainOut = waiting.filter((o) => !o.parentId);
  const threadOut = thread ? waiting.filter((o) => o.parentId === thread.parent.id) : [];

  /* ---------- the timeline, in day sections ---------- */

  type Item = { m: MessageView; key: string; enter: boolean; delivery?: Delivery };
  const items: Item[] = [
    ...messages.map((m) => ({ m, key: keyFor(m), enter: enterFor(m) })),
    ...mainOut.map((o) => ({ m: outgoingView(o), key: `c:${o.clientId}`, enter: true, delivery: deliveryFor(o) })),
  ];
  const firstUnread = messages.find((m) => m.sequence > unreadFrom && !m.mine && m.state === "ok");
  const days: { label: string; key: string; rows: React.ReactNode[] }[] = [];
  let previous: MessageView | null = null;
  for (const { m, key, enter, delivery } of items) {
    const newDay = !previous || !sameDay(previous.createdAt, m.createdAt, tz);
    if (newDay) days.push({ label: dayLabel(m.createdAt, now, tz), key: `day-${key}`, rows: [] });
    const rows = days[days.length - 1].rows;
    const divider = firstUnread?.id === m.id && unreadFrom > 0;
    if (divider) {
      rows.push(
        <div key="unread" data-unread-divider className="my-4 flex items-center gap-3" role="separator" aria-label="New messages">
          <span className="h-px flex-1 bg-live/70" />
          <span className="rounded-full bg-live px-2.5 py-0.5 text-[0.7rem] font-bold tracking-wide text-live-foreground uppercase">New messages</span>
          <span className="h-px flex-1 bg-live/70" />
        </div>,
      );
    }
    const grouped = !newDay && !divider && groupedWith(previous, m);
    rows.push(<MessageBubble key={key} message={m} grouped={grouped} direct={direct} enter={enter} delivery={delivery} actions={bubbleActions(m)} />);
    previous = m;
  }

  const placeholder = direct ? `Message ${detail.title}` : detail.kind === "barakah" ? "Share a win…" : detail.kind === "salam" ? "Say salām and introduce yourself…" : `Message ${detail.title}`;
  const isEmpty = !items.length;
  const empty =
    detail.kind === "salam" ? "No introductions yet. Be the first to say salām."
    : detail.kind === "barakah" ? "No wins shared yet. What went well for you this week?"
    : detail.kind === "noticeboard" ? "No notices yet. News from the team will appear here."
    : "No messages yet. Start the conversation.";
  const suggestions = !isEmpty ? undefined : direct ? ["As-salāmu ‘alaykum 👋", "How are you finding the course?"] : detail.kind === "salam" || detail.kind === "group" ? ["As-salāmu ‘alaykum, everyone 👋"] : undefined;

  return (
    <PreviewSourceProvider value={fileSource}>
      <div className="flex h-full min-h-0">
        <section aria-labelledby="conversation-title" className={cn("relative flex min-w-0 flex-1 flex-col", thread && "hidden xl:flex")}>
          <header className="z-20 flex min-h-16 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur-md sm:px-5">
            <Button asChild variant="ghost" size="icon" className="-ml-1 rounded-full lg:hidden">
              <Link href={backHref} aria-label="All conversations">
                <ArrowLeftIcon className="size-5" aria-hidden="true" />
              </Link>
            </Button>
            <KindIcon kind={detail.kind} name={detail.title} />
            <div className="min-w-0 flex-1">
              <h1 id="conversation-title" className="truncate text-base leading-tight font-semibold sm:text-lg">
                {direct && memberHref ? (
                  <Link href={memberHref} className="hover:underline">
                    {detail.title}
                  </Link>
                ) : (
                  detail.title
                )}
              </h1>
              <p className="truncate text-[0.8rem] text-muted-foreground">
                {direct ? "Direct message" : detail.kind === "group" && detail.memberCount != null ? `${detail.memberCount} members` : detail.description}
                {detail.slowModeSeconds ? ` · Slow mode ${detail.slowModeSeconds}s` : ""}
              </p>
            </div>
            {detail.kind === "group" && detail.memberCount != null && (
              <Badge tone="outline" className="hidden sm:inline-flex">
                <UsersIcon aria-hidden="true" /> {detail.memberCount}
              </Badge>
            )}
            <Button variant="ghost" size="icon" className="rounded-full" aria-label="Conversation details" onClick={() => setDetails(true)}>
              <InfoIcon className="size-5" aria-hidden="true" />
            </Button>
          </header>

          {pinned.length > 0 && (
            <button type="button" onClick={() => setDetails(true)} className="z-10 flex items-center gap-2.5 border-b border-border bg-gold-soft/50 px-4 py-2 text-left transition-colors hover:bg-gold-soft/80 sm:px-5">
              <PinIcon className="size-4 shrink-0 text-gold" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm">
                <span className="font-semibold">{pinned[0].author.name}:</span> {pinned[0].body}
              </span>
              {pinned.length > 1 && <span className="shrink-0 text-sm font-semibold text-primary">+{pinned.length - 1} more</span>}
            </button>
          )}

          <div
            ref={scroller}
            onScroll={onScroll}
            className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[radial-gradient(1100px_420px_at_85%_-8%,color-mix(in_oklab,var(--primary)_7%,transparent),transparent),radial-gradient(900px_380px_at_0%_105%,color-mix(in_oklab,var(--gold)_5%,transparent),transparent)] px-3 pb-5 [scroll-padding-bottom:1.25rem] sm:px-6"
            aria-live="polite"
            aria-relevant="additions"
          >
            {hasEarlier && (
              <div className="flex justify-center pt-4">
                <Button variant="secondary" size="sm" className="rounded-full" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
                  {loadingEarlier ? <LoaderCircleIcon className="animate-spin" aria-hidden="true" /> : <ChevronUpIcon aria-hidden="true" />} Earlier messages
                </Button>
              </div>
            )}
            {isEmpty ? (
              direct ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-500">
                  <KindIcon kind="dm" name={detail.title} className="size-20 text-2xl" />
                  <div>
                    <p className="text-lg font-semibold">{detail.title}</p>
                    <p className="mt-1 max-w-xs text-sm text-muted-foreground">This is the start of your conversation. Say salām, ask a question, or share something from the course.</p>
                  </div>
                  {memberHref && (
                    <Button asChild variant="secondary" size="sm" className="rounded-full">
                      <Link href={memberHref}>View profile</Link>
                    </Button>
                  )}
                </div>
              ) : (
                <EmptyState illustration="conversation" title={empty} className="h-full" />
              )
            ) : (
              days.map((d) => (
                <section key={d.key} aria-label={d.label}>
                  <div className="my-3 flex justify-center" role="separator" aria-label={d.label}>
                    <span className="rounded-full border border-border/70 bg-background px-3 py-1 text-xs font-semibold text-muted-foreground shadow-card">{d.label}</span>
                  </div>
                  {d.rows}
                </section>
              ))
            )}
          </div>

          <div className={cn("pointer-events-none absolute right-4 bottom-24 z-20 transition-[opacity,transform] duration-200 sm:right-6", away || newBelow ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0")}>
            <button
              type="button"
              tabIndex={away || newBelow ? 0 : -1}
              aria-hidden={!(away || newBelow)}
              onClick={() => {
                toBottom();
                setNewBelow(0);
              }}
              aria-label={newBelow ? `${newBelow} new ${newBelow === 1 ? "message" : "messages"}, jump to latest` : "Jump to latest"}
              className={cn("relative flex size-11 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-lift transition-transform hover:scale-105 active:scale-95", (away || newBelow) && "pointer-events-auto")}
            >
              <ArrowDownIcon className="size-5" aria-hidden="true" />
              {newBelow > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[0.7rem] font-bold text-primary-foreground tabular-nums motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden="true">
                  {newBelow > 99 ? "99+" : newBelow}
                </span>
              )}
            </button>
          </div>

          <div className="border-t border-border bg-background/85 px-3 pt-3 pb-3 backdrop-blur-md sm:px-5">
            {notice && (
              <p role="status" className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning motion-safe:animate-in motion-safe:fade-in-0">
                {notice}
                <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="inline-flex size-7 items-center justify-center rounded-full hover:bg-background/40">
                  <XIcon className="size-4" aria-hidden="true" />
                </button>
              </p>
            )}
            {!detail.joined ? (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-3 text-center sm:flex-row sm:justify-between sm:text-left">
                <p className="text-sm text-muted-foreground">You’re reading as a guest. Join this group to post and get updates.</p>
                <Button
                  size="sm"
                  className="rounded-full"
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
              <Composer
                placeholder={placeholder}
                disabledNote={detail.canPost ? null : detail.postNote}
                onSend={(body, files) => send(body, files)}
                onUpload={(file) => api.upload(detail.id, file)}
                draftKey={detail.id}
                seed={seedMain}
                suggestions={suggestions}
              />
            )}
          </div>
        </section>

        {(thread || threadLoading) && (
          <aside aria-label="Thread" className="flex w-full min-w-0 flex-col border-border motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4 motion-safe:duration-300 xl:w-[26rem] xl:shrink-0 xl:border-l">
            <header className="flex min-h-16 items-center gap-2 border-b border-border px-3 sm:px-5">
              <Button variant="ghost" size="icon" className="-ml-1 rounded-full xl:hidden" aria-label="Back to the conversation" onClick={() => setThread(null)}>
                <ArrowLeftIcon className="size-5" aria-hidden="true" />
              </Button>
              <div className="min-w-0 flex-1">
                <h2 className="text-base leading-tight font-semibold sm:text-lg">Thread</h2>
                <p className="truncate text-[0.8rem] text-muted-foreground">in {detail.title}</p>
              </div>
              <Button variant="ghost" size="icon" className="hidden rounded-full xl:inline-flex" aria-label="Close thread" onClick={() => setThread(null)}>
                <XIcon className="size-5" aria-hidden="true" />
              </Button>
            </header>
            {thread ? (
              <>
                <div ref={threadScroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-5 sm:px-5" aria-live="polite" aria-relevant="additions">
                  <MessageBubble message={thread.parent} grouped={false} direct={direct} actions={bubbleActions(thread.parent)} inThread />
                  <div className="my-4 flex items-center gap-3" role="separator">
                    <span className="text-xs font-semibold text-muted-foreground">
                      {thread.replies.length + threadOut.length} {thread.replies.length + threadOut.length === 1 ? "reply" : "replies"}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                  {[...thread.replies.map((r) => ({ m: r, key: keyFor(r), enter: enterFor(r), delivery: undefined as Delivery | undefined })), ...threadOut.map((o) => ({ m: outgoingView(o), key: `c:${o.clientId}`, enter: true, delivery: deliveryFor(o) }))].map(({ m, key, enter, delivery }, i, all) => (
                    <MessageBubble key={key} message={m} grouped={groupedWith(all[i - 1]?.m, m)} direct={direct} enter={enter} delivery={delivery} actions={bubbleActions(m)} inThread />
                  ))}
                </div>
                <div className="border-t border-border px-3 py-3 sm:px-5">
                  {thread.parent.state !== "ok" ? (
                    <p className="text-center text-sm text-muted-foreground">This thread is closed.</p>
                  ) : (
                    <Composer
                      compact
                      placeholder="Reply in thread…"
                      disabledNote={detail.joined && detail.canPost ? null : (detail.postNote ?? "Join this group to reply.")}
                      onSend={(body, files) => send(body, files, thread.parent.id)}
                      onUpload={(file) => api.upload(detail.id, file)}
                      draftKey={`${detail.id}:${thread.parent.id}`}
                      seed={seedThread}
                    />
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
        <SheetContent className="mx-auto max-w-xl sm:mb-6 sm:rounded-xl sm:border">
          <div className="flex items-center gap-3">
            <KindIcon kind={detail.kind} name={detail.title} />
            <div className="min-w-0">
              <DialogTitle className="truncate">{detail.title}</DialogTitle>
              <DialogDescription>{direct ? "Direct message" : (detail.description ?? "A Majlis space")}</DialogDescription>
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
          {detail.canModerate && !direct && (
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
