"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AlertCircleIcon, ArrowUpIcon, BookOpenTextIcon, CheckIcon, Clock3Icon, CopyIcon, ExternalLinkIcon, HourglassIcon, MailIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { MushirLanternIcon } from "@/components/mushir/lantern-icon";
import { parseMarkdown, plainText, type MdInline } from "@/lib/mushir/markdown";
import { MUSHIR_LIMITS, type MushirConfigResponse, type MushirLink, type MushirMode, type MushirReply, type MushirSource, type MushirTopic, type MushirTurn } from "@/lib/mushir/types";
import "./mushir.css";

/* Mushir (مشير): the in-app help guide. A floating button opens a calm chat
 * panel. Sending feels like the Majlis: the question appears at once (clock),
 * Mushir's lantern "thinks" until the answer starts, the answer is written
 * out as it streams, and a failure stays in place with Retry and Edit.
 * The conversation lives in this tab only (sessionStorage); nothing is stored
 * on the server. Which help this person gets is decided by /api/mushir on the
 * server, never here. */

export type MushirAskOptions = {
  /** Called with the whole answer so far, while a model answer streams. */
  onText?: (text: string) => void;
};

export type MushirTransport = {
  config(): Promise<MushirConfigResponse>;
  ask(body: { question?: string; topicId?: string; history: MushirTurn[] }, options?: MushirAskOptions): Promise<MushirReply>;
};

class AskError extends Error {}

const COULD_NOT_ANSWER = "Mushir couldn't answer just now.";

type StreamEvent = { type: "delta"; text: string } | { type: "text"; text: string } | { type: "done"; reply: MushirReply } | { type: "error"; error: string };

function apiTransport(url: string): MushirTransport {
  return {
    async config() {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new AskError(res.status === 401 ? "Please sign in again to use Mushir." : "Mushir couldn't load just now.");
      return res.json();
    },
    async ask(body, options) {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson, application/json" }, body: JSON.stringify(body) });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new AskError((data && typeof data.error === "string" && data.error) || COULD_NOT_ANSWER);
      }
      if (!(res.headers.get("content-type") ?? "").includes("ndjson") || !res.body) return (await res.json()) as MushirReply;

      // Streamed: one JSON event a line (see app/api/mushir/route.ts).
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let text = "";
      let reply: MushirReply | null = null;
      const handle = (line: string) => {
        if (!line.trim()) return;
        let event: StreamEvent;
        try {
          event = JSON.parse(line) as StreamEvent;
        } catch {
          return;
        }
        if (event.type === "delta" || event.type === "text") {
          text = event.type === "delta" ? text + event.text : event.text;
          options?.onText?.(text);
        } else if (event.type === "done") reply = event.reply;
        else if (event.type === "error") throw new AskError(event.error || COULD_NOT_ANSWER);
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        lines.forEach(handle);
      }
      handle(buffer + decoder.decode());
      if (!reply) throw new AskError(COULD_NOT_ANSWER);
      return reply;
    },
  };
}

export const fetchTransport: MushirTransport = apiTransport("/api/mushir");

/** For visitors who are not signed in (the login and password pages): public,
 * guided help only. The server decides what a guest gets (app/api/mushir). */
export const guestTransport: MushirTransport = apiTransport("/api/mushir?mode=guest");

type Entry =
  | { id: string; role: "user"; text: string; topicId?: string; status: "sending" | "sent" | "failed"; error?: string }
  | {
      id: string;
      role: "assistant";
      text: string;
      mode: MushirMode;
      sources: MushirSource[];
      links?: MushirLink[];
      suggestions?: MushirTopic[];
      /** Still being written (streaming). Never stored. */
      streaming?: boolean;
      /** Arrived in this tab just now, so it is written out rather than shown at once. Never stored. */
      live?: boolean;
    };

type LanternState = "idle" | "thinking" | "speaking" | "settle" | "still";

const STORE_KEY = "tga-mushir-v1";
/** A guest's conversation is kept apart, so it never mixes with a signed-in one. */
const GUEST_STORE_KEY = "tga-mushir-guest-v1";
const OPEN_EVENT = "tga:mushir-open";
/** How long Mushir may stay silent: before the first word, and between words. */
const SEND_TIMEOUT_MS = 25_000;
const CLOSE_MS = 190;

/** Opens the Mushir panel from anywhere (e.g. a "Help" button in a page). */
export function openMushir() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const glide = (): ScrollBehavior => (reducedMotion() ? "auto" : "smooth");

function load(key: string): Entry[] {
  try {
    const raw = sessionStorage.getItem(key);
    const list = raw ? (JSON.parse(raw) as Entry[]) : [];
    if (!Array.isArray(list)) return [];
    // A send that was in flight when the tab reloaded did not finish.
    return list
      .filter((e) => !(e.role === "assistant" && e.streaming))
      .map((e) => (e.role === "user" && e.status === "sending" ? { ...e, status: "failed" as const, error: "Not sent." } : e.role === "assistant" ? { ...e, live: false } : e));
  } catch {
    return [];
  }
}

/** Rejects if `run` stays silent too long; every call to `bump` restarts the clock. */
function withIdleTimeout<T>(run: (bump: () => void) => Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => reject(new AskError("Mushir is taking too long. Please try again.")), SEND_TIMEOUT_MS);
    };
    bump();
    run(bump).then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export function Mushir({
  guest = false,
  transport = guest ? guestTransport : fetchTransport,
  island = false,
  floating = true,
  defaultOpen = false,
  initialEntries,
}: {
  /** Not signed in (the login and password pages): public, guided help only. */
  guest?: boolean;
  transport?: MushirTransport;
  /** Outside the app shell (the admin workspace): carry the app tokens on this element. */
  island?: boolean;
  /** Show the floating button. Off on full-height chat pages, which open it from their own Help button. */
  floating?: boolean;
  /** Design preview only. */
  defaultOpen?: boolean;
  /** Design preview only: a conversation to start from (skips sessionStorage). */
  initialEntries?: Entry[];
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [closing, setClosing] = React.useState(false);
  const [config, setConfig] = React.useState<MushirConfigResponse | null>(null);
  const [configError, setConfigError] = React.useState<string | null>(null);
  const [configAttempt, setConfigAttempt] = React.useState(0);
  const [entries, setEntries] = React.useState<Entry[]>(initialEntries ?? []);
  const [restored, setRestored] = React.useState(Boolean(initialEntries));
  const [draft, setDraft] = React.useState("");
  const [settling, setSettling] = React.useState(false);
  const launcher = React.useRef<HTMLButtonElement>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const scroller = React.useRef<HTMLDivElement>(null);
  const nearBottom = React.useRef(true);
  const titleId = React.useId();
  const storeKey = guest ? GUEST_STORE_KEY : STORE_KEY;

  // Restore this tab's conversation after hydration (no server/client mismatch).
  React.useEffect(() => {
    if (restored) return;
    setEntries(load(storeKey));
    setRestored(true);
  }, [restored, storeKey]);

  React.useEffect(() => {
    if (!restored || initialEntries) return;
    try {
      const keep = entries.filter((e) => !(e.role === "assistant" && e.streaming)).map((e) => (e.role === "assistant" ? { ...e, live: undefined } : e));
      sessionStorage.setItem(storeKey, JSON.stringify(keep.slice(-30)));
    } catch {
      /* storage full or blocked: the conversation simply isn't kept */
    }
  }, [entries, restored, initialEntries, storeKey]);

  React.useEffect(() => {
    const onOpen = () => {
      setClosing(false);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  // Load this viewer's topics the first time the panel opens (not on every page).
  React.useEffect(() => {
    if (!open || config) return;
    let live = true;
    setConfigError(null);
    transport
      .config()
      .then((c) => live && setConfig(c))
      .catch((e: unknown) => live && setConfigError(e instanceof Error ? e.message : "Mushir couldn't load just now."));
    return () => {
      live = false;
    };
  }, [open, config, transport, configAttempt]);

  // Close with a short exit (none under reduced motion), then hand focus back.
  const closeTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const close = React.useCallback(() => {
    const done = () => {
      setOpen(false);
      setClosing(false);
      requestAnimationFrame(() => launcher.current?.focus());
    };
    if (reducedMotion()) return done();
    setClosing(true);
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(done, CLOSE_MS);
  }, []);
  React.useEffect(() => () => clearTimeout(closeTimer.current), []);

  React.useEffect(() => {
    if (!open || closing) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 60);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(t);
    };
  }, [open, closing, close]);

  /* Follow the conversation: to the bottom, except that a reply taller than
   * the panel is shown from its first line (the reader starts at the top). */
  const follow = React.useCallback((behavior: ScrollBehavior) => {
    requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const lastReply = el.querySelector<HTMLElement>("[data-last-reply]");
      const top = lastReply && lastReply.offsetHeight > el.clientHeight - 48 ? lastReply.offsetTop - 12 : el.scrollHeight;
      if (Math.abs(el.scrollTop - top) > 2) el.scrollTo({ top, behavior });
    });
  }, []);

  // Open at the latest message (again once the topics have loaded); then follow
  // new ones while the reader is near the bottom: smoothly for a new message,
  // and line by line (no smooth-scroll stutter) while an answer is written.
  React.useLayoutEffect(() => {
    if (open) follow("auto");
  }, [open, config, follow]);
  const count = entries.length;
  React.useEffect(() => {
    if (open && nearBottom.current) follow(glide());
  }, [count, open, follow]);
  const onGrow = React.useCallback(() => {
    if (nearBottom.current) follow("auto");
  }, [follow]);

  const sending = entries.some((e) => e.role === "user" && e.status === "sending");
  const streaming = entries.some((e) => e.role === "assistant" && e.streaming);
  const busy = sending || streaming;

  // The lantern's mood: thinking until the first words, speaking while they
  // come, one soft settle when the answer is complete, then idle again.
  const wasBusy = React.useRef(false);
  React.useEffect(() => {
    if (wasBusy.current && !busy) {
      setSettling(true);
      const t = setTimeout(() => setSettling(false), 900);
      wasBusy.current = busy;
      return () => clearTimeout(t);
    }
    wasBusy.current = busy;
  }, [busy]);
  const lantern: LanternState = sending ? "thinking" : streaming ? "speaking" : settling ? "settle" : "idle";

  const historyBefore = (list: Entry[], id: string): MushirTurn[] => {
    const at = list.findIndex((e) => e.id === id);
    return list
      .slice(0, at < 0 ? list.length : at)
      .filter((e) => (e.role === "user" ? e.status === "sent" : e.mode === "llm" || e.mode === "guided"))
      .slice(-MUSHIR_LIMITS.turns)
      .map((e) => ({ role: e.role, content: e.text }));
  };

  const deliver = React.useCallback(
    async (entry: Extract<Entry, { role: "user" }>, history: MushirTurn[]) => {
      const replyId = uid();
      let started = false;
      const sent = (list: Entry[]) => list.map((e) => (e.id === entry.id ? { ...entry, status: "sent" as const, error: undefined } : e));
      try {
        const reply = await withIdleTimeout((bump) =>
          transport.ask(entry.topicId ? { topicId: entry.topicId, history: [] } : { question: entry.text, history }, {
            onText: (text) => {
              bump();
              if (!started) {
                started = true;
                setEntries((list) => [...sent(list), { id: replyId, role: "assistant", text, mode: "llm", sources: [], streaming: true, live: true }]);
              } else setEntries((list) => list.map((e) => (e.id === replyId && e.role === "assistant" ? { ...e, text } : e)));
            },
          }),
        );
        const final: Entry = { id: replyId, role: "assistant", text: reply.reply, mode: reply.mode, sources: reply.sources ?? [], links: reply.links, suggestions: reply.suggestions, live: started };
        setEntries((list) => (started ? list.map((e) => (e.id === replyId ? final : e)) : [...sent(list), final]));
      } catch (e) {
        const error = typeof navigator !== "undefined" && !navigator.onLine ? "You seem to be offline." : e instanceof Error ? e.message : "Not sent.";
        setEntries((list) => list.filter((x) => x.id !== replyId).map((x) => (x.id === entry.id ? { ...entry, status: "failed" as const, error } : x)));
      }
    },
    [transport],
  );

  const send = (text: string, topicId?: string) => {
    const body = text.trim().slice(0, MUSHIR_LIMITS.questionChars);
    if (!body || busy) return;
    const entry = { id: uid(), role: "user" as const, text: body, topicId, status: "sending" as const };
    const history = historyBefore(entries, "");
    nearBottom.current = true;
    setEntries((list) => [...list, entry]);
    if (!topicId) {
      setDraft("");
      if (input.current) input.current.style.height = "auto";
    }
    void deliver(entry, history);
  };

  const retry = (id: string) => {
    const entry = entries.find((e): e is Extract<Entry, { role: "user" }> => e.id === id && e.role === "user");
    if (!entry || busy) return;
    const again = { ...entry, status: "sending" as const, error: undefined };
    nearBottom.current = true;
    setEntries((list) => list.map((e) => (e.id === id ? again : e)));
    void deliver(again, historyBefore(entries, id));
  };

  const editFailed = (id: string) => {
    const entry = entries.find((e) => e.id === id);
    if (!entry) return;
    setEntries((list) => list.filter((e) => e.id !== id));
    setDraft(entry.text);
    input.current?.focus();
  };

  const reset = () => {
    setEntries([]);
    setDraft("");
    input.current?.focus();
  };

  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const last = entries[entries.length - 1];
  const followUps = last?.role === "assistant" && !last.streaming ? last.suggestions : undefined;
  const firstName = config?.firstName && config.firstName !== "there" ? config.firstName : null;
  const status = sending ? "Thinking…" : streaming ? "Writing…" : config && !config.llm ? "Your TGA help guide · quick help" : "Your TGA help guide";

  // Portalled to <body> so no page container (or its stacking context) can cover it.
  if (!mounted) return null;
  return createPortal(
    // The repo convention for portalled surfaces (components/ui/scope.tsx): "app" inside the shell, "island" elsewhere.
    <div data-ui={island ? "island" : "app"} className="mushir-ui contents font-ui text-foreground">
      {floating && (
        <button
          ref={launcher}
          type="button"
          onClick={() => {
            if (open && !closing) return close();
            setClosing(false);
            setOpen(true);
          }}
          aria-expanded={open && !closing}
          aria-haspopup="dialog"
          className={cn(
            "group fixed right-4 z-40 inline-flex h-14 items-center gap-2.5 rounded-full bg-primary pr-5 pl-2.5 text-primary-foreground shadow-[var(--elevation-lift)] ring-1 ring-black/5 transition-[transform,opacity,box-shadow,filter] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] outline-none hover:-translate-y-0.5 hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:translate-y-0 active:scale-95",
            // In the app shell, clear the mobile bottom tab bar; the admin workspace has none.
            island ? "bottom-[calc(env(safe-area-inset-bottom)+1rem)] lg:right-6 lg:bottom-6" : "bottom-[calc(4.25rem+env(safe-area-inset-bottom)+0.875rem)] lg:right-6 lg:bottom-6",
            "max-sm:size-14 max-sm:justify-center max-sm:p-0",
            open && !closing && "max-sm:pointer-events-none max-sm:scale-90 max-sm:opacity-0",
          )}
        >
          <MushirMark className="size-9" onPrimary state={open ? "still" : "idle"} />
          <span className="text-[0.95rem] font-semibold tracking-tight max-sm:sr-only">{open && !closing ? "Close Mushir" : "Ask Mushir"}</span>
        </button>
      )}

      {open && (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          data-closing={closing ? "" : undefined}
          className={cn(
            "mushir-panel fixed z-50 flex flex-col overflow-hidden bg-background text-foreground shadow-[var(--elevation-lift)]",
            "inset-0 sm:inset-auto sm:right-4 sm:w-[25rem] sm:rounded-[1.75rem] sm:border sm:border-border lg:right-6 lg:bottom-24 lg:h-[min(44rem,calc(100dvh-8rem))]",
            island ? "sm:bottom-24 sm:h-[min(42rem,calc(100dvh-8rem))]" : "sm:bottom-[calc(4.25rem+env(safe-area-inset-bottom)+5rem)] sm:h-[min(42rem,calc(100dvh-11rem))]",
          )}
        >
          <header className="relative flex items-center gap-3.5 border-b border-border/80 bg-[linear-gradient(150deg,color-mix(in_oklab,var(--gold-soft)_85%,var(--card))_0%,var(--card)_52%,color-mix(in_oklab,var(--brand-soft)_90%,var(--card))_100%)] px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
            {/* A gold hairline, the brand's ornament, along the top edge. */}
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-8 top-0 h-px bg-[linear-gradient(90deg,transparent,var(--gold-line),transparent)] opacity-70 max-sm:hidden" />
            <MushirMark className="size-12 shadow-[0_1px_0_oklch(1_0_0/0.6)_inset,0_6px_16px_-8px_color-mix(in_oklab,var(--gold)_45%,transparent)]" state={lantern} />
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="flex items-baseline gap-2 text-base leading-tight">
                <span className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">Mushir</span>
                <span aria-hidden="true" className="text-gold">
                  ·
                </span>
                <span lang="ar" dir="rtl" className="font-arabic text-[1.25rem] leading-none text-foreground/85">
                  مشير
                </span>
              </h2>
              <p className="mt-0.5 truncate text-[0.8rem] text-muted-foreground" aria-hidden={busy || undefined}>
                <span key={status} className="inline-block motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300">
                  {status}
                </span>
              </p>
            </div>
            {entries.length > 0 && (
              <button type="button" onClick={reset} disabled={busy} className="inline-flex size-10 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-200 hover:bg-card/80 hover:text-foreground active:scale-90 disabled:opacity-40" aria-label="Start a new conversation" title="New conversation">
                <RotateCcwIcon className="size-[1.1rem]" aria-hidden="true" />
              </button>
            )}
            <button type="button" onClick={close} className="inline-flex size-10 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-200 hover:bg-card/80 hover:text-foreground active:scale-90" aria-label="Close Mushir">
              <XIcon className="size-5" aria-hidden="true" />
            </button>
          </header>

          <div
            ref={scroller}
            onScroll={(e) => {
              const el = e.currentTarget;
              nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            }}
            className="flex-1 overflow-y-auto overscroll-contain bg-[color-mix(in_oklab,var(--muted)_42%,var(--background))] px-4 pt-6 pb-5"
          >
            {/* While an answer is written, screen readers wait for the whole of it rather than every word. */}
            <ol className="flex flex-col gap-5" aria-live="polite" aria-relevant="additions" aria-busy={streaming || undefined}>
              <li>
                <Welcome firstName={firstName} guest={guest} />
                <div className="mt-4">
                  {config ? (
                    <Chips topics={config.topics} onPick={(t) => send(t.label, t.id)} disabled={busy} label="Help topics" heading={entries.length ? undefined : "Popular topics"} />
                  ) : configError ? (
                    <Trouble
                      message={configError}
                      action={
                        <button type="button" onClick={() => setConfigAttempt((n) => n + 1)} className={SMALL_ACTION}>
                          <RotateCcwIcon className="size-3.5" aria-hidden="true" /> Try again
                        </button>
                      }
                    />
                  ) : (
                    <div className="flex flex-wrap justify-center gap-2" aria-hidden="true">
                      {[7.5, 9, 6.5, 8].map((w, i) => (
                        <span key={i} className="h-10 animate-pulse rounded-full bg-muted" style={{ width: `${w}rem` }} />
                      ))}
                    </div>
                  )}
                </div>
              </li>
              {entries.map((entry, i) =>
                entry.role === "user" ? (
                  <UserBubble key={entry.id} entry={entry} onRetry={() => retry(entry.id)} onEdit={() => editFailed(entry.id)} disabled={busy} />
                ) : (
                  <li key={entry.id} data-last-reply={i === entries.length - 1 ? "" : undefined} className={cn("relative", !entry.live && "mushir-rise")}>
                    <AssistantReply entry={entry} onGrow={onGrow} settle={i === entries.length - 1 && (entry.streaming || settling)} />
                  </li>
                ),
              )}
              {sending && (
                <li className="mushir-rise">
                  <AssistantBubble state="thinking">
                    <span className="flex h-6 items-center gap-1.5" aria-hidden="true">
                      {[0, 180, 360].map((d) => (
                        <span key={d} className="mushir-ember size-1.5 rounded-full bg-gold-line" style={{ animationDelay: `${d}ms` }} />
                      ))}
                    </span>
                    <span className="sr-only">Mushir is thinking</span>
                  </AssistantBubble>
                </li>
              )}
              {followUps && followUps.length > 0 && !busy && (
                <li className="pl-11">
                  <Chips topics={followUps} onPick={(t) => send(t.label, t.id)} disabled={busy} label="Related topics" align="start" />
                </li>
              )}
            </ol>
          </div>

          <form
            className="border-t border-border/80 bg-background px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <div className="flex items-end gap-1.5 rounded-[1.6rem] border border-input bg-card p-1.5 shadow-card transition-[box-shadow,border-color] duration-200 focus-within:border-ring/60 focus-within:ring-[3px] focus-within:ring-ring/20">
              <label htmlFor={`${titleId}-q`} className="sr-only">
                Ask Mushir a question
              </label>
              <textarea
                id={`${titleId}-q`}
                ref={input}
                value={draft}
                rows={1}
                maxLength={MUSHIR_LIMITS.questionChars}
                placeholder="Ask about classes, tasks, payments…"
                onChange={(e) => {
                  setDraft(e.target.value);
                  const el = e.currentTarget;
                  el.style.height = "auto";
                  el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send(draft);
                  }
                }}
                className="max-h-[8.25rem] min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-base leading-6 outline-none placeholder:text-muted-foreground"
              />
              {draft.length > MUSHIR_LIMITS.questionChars - 80 && (
                <span className={cn("self-center px-1 text-xs tabular-nums", draft.length >= MUSHIR_LIMITS.questionChars ? "text-warning" : "text-muted-foreground")} aria-live="polite">
                  {MUSHIR_LIMITS.questionChars - draft.length}
                </span>
              )}
              <button
                type="submit"
                aria-label="Send"
                disabled={!draft.trim() || busy}
                className={cn(
                  "inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,color,transform,opacity] duration-300 ease-[var(--mushir-spring)] focus-visible:ring-[3px] focus-visible:ring-ring/40",
                  draft.trim() && !busy ? "scale-100 bg-primary text-primary-foreground hover:brightness-110 active:scale-90" : "scale-90 bg-muted text-muted-foreground opacity-70",
                )}
              >
                <ArrowUpIcon className="size-5" strokeWidth={2.5} aria-hidden="true" />
              </button>
            </div>
            <p className="mt-2 px-2 text-center text-[0.75rem] leading-snug text-muted-foreground">Mushir helps with the platform, not questions of deen. For anything important, check with the TGA team.</p>
          </form>
        </section>
      )}
    </div>,
    document.body,
  );
}

/* ── Parts ─────────────────────────────────────────────── */

const SMALL_ACTION =
  "inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[0.8rem] font-semibold text-foreground shadow-card transition-[background-color,transform,border-color] duration-150 hover:border-primary/40 hover:bg-brand-soft hover:text-primary active:scale-95 disabled:opacity-50";

/** Mushir's lantern in a soft chip, with its warm light behind it. */
function MushirMark({ className, onPrimary = false, state = "still" }: { className?: string; onPrimary?: boolean; state?: LanternState }) {
  return (
    <span aria-hidden="true" data-state={state} data-on-primary={onPrimary ? "" : undefined} className={cn("mushir-mark flex shrink-0 items-center justify-center rounded-full", onPrimary ? "bg-primary-foreground/12" : "bg-brand-soft", className)}>
      <span className="mushir-glow" />
      <span className="mushir-figure">
        <MushirLanternIcon className={cn("size-[60%]", onPrimary ? "text-current" : "text-primary")} />
      </span>
    </span>
  );
}

function Welcome({ firstName, guest = false }: { firstName: string | null; guest?: boolean }) {
  return (
    <div className="mushir-rise flex flex-col items-center px-2 text-center">
      <MushirMark className="size-16" state="still" />
      <p className="mt-4 font-display text-[1.45rem] leading-tight font-semibold tracking-[-0.015em]">
        As-salāmu ʿalaykum{firstName ? `, ${firstName}` : ""}
      </p>
      <p className="mt-2 max-w-[19rem] text-[0.92rem] leading-relaxed text-muted-foreground">
        {guest
          ? "I'm Mushir, your guide to TGA. I can help with signing in, resetting your password or registering. Start with a topic below."
          : "I'm Mushir, your guide to TGA. Ask me anything about using the platform, or start with a topic below."}
      </p>
    </div>
  );
}

function Trouble({ message, action }: { message: string; action?: React.ReactNode }) {
  return (
    <div role="alert" className="mx-auto flex max-w-[20rem] flex-col items-center gap-2.5 rounded-2xl border border-warning/25 bg-warning-soft/70 px-4 py-3.5 text-center">
      <p className="flex items-center gap-2 text-[0.88rem] text-warning">
        <AlertCircleIcon className="size-4 shrink-0" aria-hidden="true" /> {message}
      </p>
      {action}
    </div>
  );
}

function AssistantBubble({ children, tone = "default", state = "still" }: { children: React.ReactNode; tone?: "default" | "deferral" | "limit"; state?: LanternState }) {
  return (
    <div className="flex items-start gap-2.5">
      <MushirMark className="mt-0.5 size-8" state={state} />
      <div
        className={cn(
          "min-w-0 max-w-[86%] rounded-[1.25rem] rounded-tl-md border px-4 py-3 text-[0.95rem] leading-relaxed shadow-[0_1px_2px_oklch(0_0_0/0.04)]",
          tone === "deferral" ? "border-gold-line bg-gold-soft/60 text-foreground" : "border-border bg-card text-card-foreground",
        )}
      >
        {children}
      </div>
    </div>
  );
}

const MODE_LABEL: Partial<Record<MushirMode, { label: string; Icon: typeof BookOpenTextIcon }>> = {
  guided: { label: "Quick help", Icon: BookOpenTextIcon },
  limit: { label: "Quick help", Icon: HourglassIcon },
};

/** Writes out streamed text at a calm, even pace (bursts from the network are
 * smoothed into a steady flow); shows everything at once under reduced motion
 * or for text that didn't arrive just now. */
function useWrittenOut(text: string, live: boolean) {
  const [shown, setShown] = React.useState(live ? 0 : text.length);
  const shownRef = React.useRef(shown);
  const prev = React.useRef(text);

  React.useEffect(() => {
    // A replacement that isn't an extension (a fallback answer): continue from what they share.
    if (!text.startsWith(prev.current)) {
      let same = 0;
      while (same < text.length && same < prev.current.length && text[same] === prev.current[same]) same++;
      shownRef.current = Math.min(shownRef.current, same);
    }
    prev.current = text;
    if (!live || reducedMotion()) {
      shownRef.current = text.length;
      setShown(text.length);
      return;
    }
    let raf = 0;
    const tick = () => {
      const left = text.length - shownRef.current;
      if (left <= 0) return;
      shownRef.current += Math.max(1, Math.ceil(left / 10));
      setShown(shownRef.current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, live]);

  const at = Math.min(shown, text.length);
  return { text: text.slice(0, at), done: at >= text.length };
}

function AssistantReply({ entry, onGrow, settle }: { entry: Extract<Entry, { role: "assistant" }>; onGrow: () => void; settle: boolean }) {
  const tone = entry.mode === "deferral" ? "deferral" : entry.mode === "limit" ? "limit" : "default";
  const written = useWrittenOut(entry.text, Boolean(entry.live));
  const writing = Boolean(entry.streaming) || !written.done;
  const [lead, body] = entry.mode === "limit" && !writing ? splitLead(written.text) : [null, written.text];
  const badge = MODE_LABEL[entry.mode];

  React.useEffect(() => {
    onGrow();
  }, [written.text, writing, onGrow]);

  return (
    <AssistantBubble tone={tone} state={writing ? "speaking" : settle ? "settle" : "still"}>
      {entry.mode === "deferral" && (
        <p className="mb-1.5 flex items-center gap-1.5 text-[0.8rem] font-semibold text-gold">
          <BookOpenTextIcon className="size-4" aria-hidden="true" /> A question for your teachers
        </p>
      )}
      {lead && (
        <p className="mb-2.5 flex gap-2 rounded-lg bg-warning-soft px-2.5 py-1.5 text-[0.85rem] text-warning">
          <HourglassIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{lead}</span>
        </p>
      )}
      <div>
        <Markdown text={body} />
        {writing && <span className="mushir-caret" aria-hidden="true" />}
      </div>
      {!writing && (
        <div className={cn(entry.live && "mushir-rise")}>
          {entry.links && entry.links.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {entry.links.map((l) => (
                <LinkPill key={l.href} link={l} />
              ))}
            </div>
          )}
          {(entry.sources.length > 0 || badge || entry.mode === "llm" || entry.mode === "guided") && (
            <div className="mt-3 flex items-start gap-2 border-t border-border/70 pt-2.5">
              <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-[0.75rem] text-muted-foreground">
                {badge && (
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <badge.Icon className="size-3.5" aria-hidden="true" /> {badge.label}
                    {entry.sources.length > 0 && <span aria-hidden="true">·</span>}
                  </span>
                )}
                {entry.sources.length > 0 && (
                  <>
                    <span>{entry.mode === "llm" ? "From TGA help:" : "TGA help:"}</span>
                    {entry.sources.map((s, i) => (
                      <span key={s.id}>
                        {s.title}
                        {i < entry.sources.length - 1 ? "," : ""}
                      </span>
                    ))}
                  </>
                )}
              </p>
              {(entry.mode === "llm" || entry.mode === "guided") && <CopyButton value={plainText(entry.text)} label="Copy answer" variant="ghost" />}
            </div>
          )}
        </div>
      )}
    </AssistantBubble>
  );
}

function splitLead(text: string): [string | null, string] {
  const at = text.indexOf("\n\n");
  return at < 0 ? [null, text] : [text.slice(0, at), text.slice(at + 2)];
}

/* ── Answer text: basic markdown, rendered as elements (never as HTML) ── */

function Markdown({ text }: { text: string }) {
  const blocks = React.useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className="flex flex-col gap-2.5 break-words">
      {blocks.map((b, i) =>
        b.t === "p" ? (
          <p key={i} className="whitespace-pre-wrap">
            <Inline nodes={b.c} />
          </p>
        ) : (
          React.createElement(
            b.t,
            { key: i, className: cn("flex flex-col gap-1.5 pl-5", b.t === "ul" ? "list-disc marker:text-gold-line" : "list-decimal marker:text-muted-foreground marker:text-[0.85em]") },
            b.items.map((item, j) => (
              <li key={j} className="pl-0.5">
                <Inline nodes={item} />
              </li>
            )),
          )
        ),
      )}
    </div>
  );
}

function Inline({ nodes }: { nodes: MdInline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.t) {
          case "text":
            return <React.Fragment key={i}>{n.v}</React.Fragment>;
          case "strong":
            return (
              <strong key={i} className="font-semibold text-foreground">
                <Inline nodes={n.c} />
              </strong>
            );
          case "em":
            return (
              <em key={i}>
                <Inline nodes={n.c} />
              </em>
            );
          case "code":
            return (
              <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
                {n.v}
              </code>
            );
          case "link":
            return <InlineLink key={i} label={n.label} href={n.href} />;
        }
      })}
    </>
  );
}

const INLINE_LINK = "font-semibold text-primary underline decoration-primary/30 underline-offset-[3px] transition-colors hover:decoration-primary";

function InlineLink({ label, href }: { label: string; href: string }) {
  if (href.startsWith("mailto:")) {
    // No mail app on most desktops: show the address and copy it instead.
    const address = href.slice(7);
    return (
      <>
        {label !== address && `${label} `}
        <CopyButton value={address} label={address} variant="inline" />
      </>
    );
  }
  if (href.startsWith("/")) {
    return (
      <Link href={href} className={INLINE_LINK}>
        {label}
      </Link>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={INLINE_LINK}>
      {label}
    </a>
  );
}

/* ── Copy, with a small "Copied" ── */

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers or a blocked clipboard API: the classic way.
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function CopyButton({ value, label, variant, icon }: { value: string; label: string; variant: "email" | "inline" | "ghost"; icon?: React.ReactNode }) {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const onClick = async () => {
    const ok = await copyText(value);
    setState(ok ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  };
  const feedback =
    state === "copied" ? (
      <span className="mushir-pop inline-flex items-center gap-1 text-success">
        <CheckIcon className="size-3.5" strokeWidth={3} aria-hidden="true" /> Copied
      </span>
    ) : state === "failed" ? (
      <span className="mushir-pop text-warning">Couldn&apos;t copy</span>
    ) : null;
  const live = (
    <span className="sr-only" role="status">
      {state === "copied" ? `Copied ${variant === "ghost" ? "the answer" : value}` : state === "failed" ? "Couldn't copy. Please select the text instead." : ""}
    </span>
  );

  if (variant === "inline") {
    return (
      <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
        <button type="button" onClick={onClick} className={cn(INLINE_LINK, "inline-flex items-baseline gap-1 rounded-sm")} title="Copy email address">
          {label}
          <CopyIcon className="size-3 translate-y-[1px] self-center" aria-hidden="true" />
        </button>
        {feedback && <span className="text-[0.8rem]">{feedback}</span>}
        {live}
      </span>
    );
  }
  if (variant === "ghost") {
    return (
      <span className="relative shrink-0">
        <button type="button" onClick={onClick} aria-label={label} title={label} className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-[0.75rem] font-semibold text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-muted hover:text-foreground active:scale-90">
          {feedback ?? <CopyIcon className="size-3.5" aria-hidden="true" />}
        </button>
        {live}
      </span>
    );
  }
  // "email": a small contact card. The address is always visible; pressing copies it.
  return (
    <span className="flex w-full">
      <button
        type="button"
        onClick={onClick}
        aria-label={`${label}: copy the email address ${value}`}
        className={cn(
          "group/email flex w-full min-w-0 items-center gap-3 rounded-2xl border border-primary/15 bg-brand-soft px-3.5 py-2.5 text-left transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-px hover:border-primary/35 active:translate-y-0 active:scale-[0.98]",
          state === "copied" && "border-success/40 bg-success-soft",
        )}
      >
        <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card text-primary shadow-card">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.85rem] leading-snug font-semibold text-primary">{label}</span>
          <span className="block text-[0.8rem] leading-snug [overflow-wrap:anywhere] text-foreground/80">{value}</span>
        </span>
        <span className="shrink-0 text-[0.75rem] font-semibold text-muted-foreground transition-colors group-hover/email:text-primary">
          {feedback ?? (
            <span className="inline-flex items-center gap-1">
              <CopyIcon className="size-3.5" aria-hidden="true" /> Copy
            </span>
          )}
        </span>
      </button>
      {live}
    </span>
  );
}

const PILL =
  "inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand-soft px-3.5 text-[0.85rem] font-semibold text-primary transition-[filter,transform,background-color,color] duration-150 hover:-translate-y-px hover:brightness-95 active:translate-y-0 active:scale-[0.96]";

function LinkPill({ link }: { link: MushirLink }) {
  if (link.href.startsWith("mailto:")) {
    // mailto: does nothing on a device without a mail app (most desktops), so
    // copy the address instead; the address itself is in the answer above.
    const address = link.href.slice(7).split("?")[0];
    return <CopyButton value={address} label={link.label} variant="email" icon={<MailIcon className="size-4" aria-hidden="true" />} />;
  }
  const external = /^https?:/.test(link.href);
  return external ? (
    <a href={link.href} target="_blank" rel="noopener noreferrer" className={PILL}>
      {link.label} <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </a>
  ) : (
    <Link href={link.href} className={PILL}>
      {link.label} <span aria-hidden="true">→</span>
    </Link>
  );
}

function UserBubble({ entry, onRetry, onEdit, disabled }: { entry: Extract<Entry, { role: "user" }>; onRetry: () => void; onEdit: () => void; disabled: boolean }) {
  const failed = entry.status === "failed";
  return (
    <li className="mushir-rise flex flex-col items-end gap-1.5" aria-busy={entry.status === "sending"}>
      <div
        className={cn(
          "flow-root max-w-[86%] rounded-[1.25rem] rounded-tr-md bg-primary px-4 pt-2.5 pb-2 text-[0.95rem] leading-relaxed text-primary-foreground shadow-[0_1px_2px_oklch(0_0_0/0.06)] transition-opacity duration-300 dark:bg-[color-mix(in_oklab,var(--primary)_30%,var(--card))] dark:text-foreground",
          entry.status === "sending" && "opacity-80",
          failed && "opacity-90 ring-2 ring-warning/50",
        )}
      >
        <span className="break-words whitespace-pre-wrap">{entry.text}</span>
        <span className="float-right mt-[0.4rem] ml-3 flex h-4 items-end text-primary-foreground/75 dark:text-foreground/60">
          {entry.status === "sending" ? (
            <Clock3Icon className="size-3.5 motion-safe:animate-[spin_3s_linear_infinite]" aria-label="Sending" />
          ) : failed ? (
            <AlertCircleIcon className="size-3.5" aria-label="Not sent" />
          ) : null}
        </span>
      </div>
      {failed && (
        <div role="alert" className="mushir-rise flex max-w-[86%] flex-wrap items-center justify-end gap-2 rounded-2xl bg-warning-soft/80 py-1.5 pr-1.5 pl-3 text-[0.8rem] text-warning">
          <span>{friendlyError(entry.error)}</span>
          <span className="flex gap-1.5">
            <button type="button" onClick={onRetry} disabled={disabled} className={SMALL_ACTION}>
              <RotateCcwIcon className="size-3.5" aria-hidden="true" /> Retry
            </button>
            {!entry.topicId && (
              <button type="button" onClick={onEdit} className={SMALL_ACTION}>
                Edit
              </button>
            )}
          </span>
        </div>
      )}
    </li>
  );
}

/** Errors in Mushir's own voice: calm, and always with a way forward. */
function friendlyError(error?: string) {
  if (!error || error === "Not sent." || error === COULD_NOT_ANSWER || error === `${COULD_NOT_ANSWER} Please try again.`) return "Sorry, I couldn't answer that just now. Please try again in a moment.";
  return error;
}

function Chips({ topics, onPick, disabled, label, heading, align = "center" }: { topics: MushirTopic[]; onPick: (t: MushirTopic) => void; disabled: boolean; label: string; heading?: string; align?: "center" | "start" }) {
  if (!topics.length) return null;
  return (
    <div>
      {heading && <p className="mb-2.5 text-center text-[0.7rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase">{heading}</p>}
      <ul className={cn("mushir-chips flex flex-wrap gap-2", align === "center" ? "justify-center" : "justify-start")} aria-label={label}>
        {topics.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(t)}
              className="inline-flex min-h-10 items-center rounded-full border border-border bg-card px-4 text-left text-sm font-medium shadow-card transition-[background-color,border-color,color,transform,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 hover:border-primary/35 hover:bg-brand-soft hover:text-primary hover:shadow-[var(--elevation-lift)] active:translate-y-0 active:scale-[0.96] active:duration-75 disabled:pointer-events-none disabled:opacity-55"
            >
              {t.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type { Entry as MushirEntry };
