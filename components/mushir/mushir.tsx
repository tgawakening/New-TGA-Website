"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AlertCircleIcon, ArrowUpIcon, BookOpenTextIcon, Clock3Icon, ExternalLinkIcon, HourglassIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { MUSHIR_LIMITS, type MushirConfigResponse, type MushirLink, type MushirMode, type MushirReply, type MushirSource, type MushirTopic, type MushirTurn } from "@/lib/mushir/types";

/* Mushir (مشير): the in-app help guide. A floating button opens a calm chat
 * panel. Sending feels like the Majlis: the question appears at once (clock),
 * Mushir "writes" (three dots), a failure stays in place with Retry and Edit.
 * The conversation lives in this tab only (sessionStorage); nothing is stored
 * on the server. Which help this person gets is decided by /api/mushir on the
 * server, never here. */

export type MushirTransport = {
  config(): Promise<MushirConfigResponse>;
  ask(body: { question?: string; topicId?: string; history: MushirTurn[] }): Promise<MushirReply>;
};

class AskError extends Error {}

export const fetchTransport: MushirTransport = {
  async config() {
    const res = await fetch("/api/mushir", { cache: "no-store" });
    if (!res.ok) throw new AskError(res.status === 401 ? "Please sign in again to use Mushir." : "Mushir couldn't load just now.");
    return res.json();
  },
  async ask(body) {
    const res = await fetch("/api/mushir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new AskError((data && typeof data.error === "string" && data.error) || "Mushir couldn't answer just now.");
    return data as MushirReply;
  },
};

type Entry =
  | { id: string; role: "user"; text: string; topicId?: string; status: "sending" | "sent" | "failed"; error?: string }
  | { id: string; role: "assistant"; text: string; mode: MushirMode; sources: MushirSource[]; links?: MushirLink[]; suggestions?: MushirTopic[] };

const STORE_KEY = "tga-mushir-v1";
const OPEN_EVENT = "tga:mushir-open";
const SEND_TIMEOUT_MS = 25_000;

/** Opens the Mushir panel from anywhere (e.g. a "Help" button in a page). */
export function openMushir() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const glide = (): ScrollBehavior => (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

function load(): Entry[] {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    const list = raw ? (JSON.parse(raw) as Entry[]) : [];
    // A send that was in flight when the tab reloaded did not finish.
    return Array.isArray(list) ? list.map((e) => (e.role === "user" && e.status === "sending" ? { ...e, status: "failed" as const, error: "Not sent." } : e)) : [];
  } catch {
    return [];
  }
}

function withTimeout<T>(promise: Promise<T>) {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new AskError("Mushir is taking too long. Please try again.")), SEND_TIMEOUT_MS))]);
}

export function Mushir({
  transport = fetchTransport,
  island = false,
  floating = true,
  defaultOpen = false,
  initialEntries,
}: {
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
  const [config, setConfig] = React.useState<MushirConfigResponse | null>(null);
  const [configError, setConfigError] = React.useState<string | null>(null);
  const [entries, setEntries] = React.useState<Entry[]>(initialEntries ?? []);
  const [restored, setRestored] = React.useState(Boolean(initialEntries));
  const [draft, setDraft] = React.useState("");
  const launcher = React.useRef<HTMLButtonElement>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const scroller = React.useRef<HTMLDivElement>(null);
  const nearBottom = React.useRef(true);
  const titleId = React.useId();

  // Restore this tab's conversation after hydration (no server/client mismatch).
  React.useEffect(() => {
    if (restored) return;
    setEntries(load());
    setRestored(true);
  }, [restored]);

  React.useEffect(() => {
    if (!restored || initialEntries) return;
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify(entries.slice(-30)));
    } catch {
      /* storage full or blocked: the conversation simply isn't kept */
    }
  }, [entries, restored, initialEntries]);

  React.useEffect(() => {
    const onOpen = () => setOpen(true);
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
  }, [open, config, transport]);

  const close = React.useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 60);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(t);
    };
  }, [open, close]);

  /* Follow the conversation: to the bottom, except that a reply taller than
   * the panel is shown from its first line (the reader starts at the top). */
  const follow = React.useCallback((behavior: ScrollBehavior) => {
    requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const lastReply = el.querySelector<HTMLElement>("[data-last-reply]");
      const top = lastReply && lastReply.offsetHeight > el.clientHeight - 48 ? lastReply.offsetTop - 12 : el.scrollHeight;
      el.scrollTo({ top, behavior });
    });
  }, []);

  // Open at the latest message (again once the topics have loaded); then follow
  // new ones while the reader is near the bottom.
  React.useLayoutEffect(() => {
    if (open) follow("auto");
  }, [open, config, follow]);
  React.useEffect(() => {
    if (open && nearBottom.current) follow(glide());
  }, [entries, open, follow]);

  const busy = entries.some((e) => e.role === "user" && e.status === "sending");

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
      try {
        const reply = await withTimeout(transport.ask(entry.topicId ? { topicId: entry.topicId, history: [] } : { question: entry.text, history }));
        setEntries((list) => [
          ...list.map((e) => (e.id === entry.id ? { ...entry, status: "sent" as const, error: undefined } : e)),
          { id: uid(), role: "assistant" as const, text: reply.reply, mode: reply.mode, sources: reply.sources ?? [], links: reply.links, suggestions: reply.suggestions },
        ]);
      } catch (e) {
        const error = typeof navigator !== "undefined" && !navigator.onLine ? "You seem to be offline." : e instanceof Error ? e.message : "Not sent.";
        setEntries((list) => list.map((x) => (x.id === entry.id ? { ...entry, status: "failed" as const, error } : x)));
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
    if (!topicId) setDraft("");
    void deliver(entry, history);
  };

  const retry = (id: string) => {
    const entry = entries.find((e): e is Extract<Entry, { role: "user" }> => e.id === id && e.role === "user");
    if (!entry || busy) return;
    const sending = { ...entry, status: "sending" as const, error: undefined };
    setEntries((list) => list.map((e) => (e.id === id ? sending : e)));
    void deliver(sending, historyBefore(entries, id));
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
  const followUps = last?.role === "assistant" ? last.suggestions : undefined;

  // Portalled to <body> so no page container (or its stacking context) can cover it.
  if (!mounted) return null;
  return createPortal(
    // The repo convention for portalled surfaces (components/ui/scope.tsx): "app" inside the shell, "island" elsewhere.
    <div data-ui={island ? "island" : "app"} className="contents font-ui text-foreground">
      {floating && (
        <button
          ref={launcher}
          type="button"
          onClick={() => (open ? close() : setOpen(true))}
          aria-expanded={open}
          aria-haspopup="dialog"
          className={cn(
            "fixed right-4 z-40 inline-flex h-14 items-center gap-2.5 rounded-full bg-primary pr-5 pl-3 text-primary-foreground shadow-[var(--elevation-lift)] ring-1 ring-black/5 transition-[transform,opacity,box-shadow] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] outline-none hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95",
            // In the app shell, clear the mobile bottom tab bar; the admin workspace has none.
            island ? "bottom-[calc(env(safe-area-inset-bottom)+1rem)] lg:right-6 lg:bottom-6" : "bottom-[calc(4.25rem+env(safe-area-inset-bottom)+0.875rem)] lg:right-6 lg:bottom-6",
            "max-sm:size-14 max-sm:justify-center max-sm:p-0",
            open && "max-sm:pointer-events-none max-sm:scale-90 max-sm:opacity-0",
          )}
        >
          <MushirMark className="size-8" onPrimary />
          <span className="text-[0.95rem] font-semibold tracking-tight max-sm:sr-only">
            {open ? "Close Mushir" : <>Ask Mushir</>}
          </span>
        </button>
      )}

      {open && (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className={cn(
            "fixed z-50 flex flex-col overflow-hidden bg-background text-foreground shadow-[var(--elevation-lift)]",
            "inset-0 sm:inset-auto sm:right-4 sm:w-[24.5rem] sm:rounded-[1.5rem] sm:border sm:border-border lg:right-6 lg:bottom-24 lg:h-[min(42rem,calc(100dvh-8rem))]",
            island ? "sm:bottom-24 sm:h-[min(40rem,calc(100dvh-8rem))]" : "sm:bottom-[calc(4.25rem+env(safe-area-inset-bottom)+5rem)] sm:h-[min(40rem,calc(100dvh-11rem))]",
            "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-3 motion-safe:duration-300",
          )}
        >
          <header className="flex items-center gap-3 border-b border-border bg-card/80 px-4 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3.5 backdrop-blur">
            <MushirMark className="size-10" />
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="flex items-baseline gap-1.5 font-ui text-base leading-tight font-semibold">
                <span lang="ar" dir="rtl" className="font-arabic text-[1.2rem] leading-none font-normal">
                  مشير
                </span>
                <span aria-hidden="true" className="text-muted-foreground">
                  ·
                </span>
                <span>Mushir</span>
              </h2>
              <p className="truncate text-[0.8rem] text-muted-foreground">{config && !config.llm ? "Your TGA help guide · quick help" : "Your TGA help guide"}</p>
            </div>
            {entries.length > 0 && (
              <button type="button" onClick={reset} className="inline-flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" aria-label="Start a new conversation" title="New conversation">
                <RotateCcwIcon className="size-[1.1rem]" aria-hidden="true" />
              </button>
            )}
            <button type="button" onClick={close} className="inline-flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" aria-label="Close Mushir">
              <XIcon className="size-5" aria-hidden="true" />
            </button>
          </header>

          <div
            ref={scroller}
            onScroll={(e) => {
              const el = e.currentTarget;
              nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            }}
            className="flex-1 overflow-y-auto overscroll-contain bg-[color-mix(in_oklab,var(--muted)_45%,var(--background))] px-4 py-5"
            aria-live="polite"
            aria-relevant="additions"
          >
            <ol className="flex flex-col gap-4">
              <li>
                <AssistantBubble>
                  <p className="font-semibold">As-salāmu ʿalaykum{config?.firstName && config.firstName !== "there" ? `, ${config.firstName}` : ""}.</p>
                  <p className="mt-1.5">I&apos;m Mushir, here to help you find your way around TGA. Ask me anything about using the platform, or choose a topic below.</p>
                </AssistantBubble>
                <div className="mt-3 pl-10">
                  {config ? (
                    <Chips topics={config.topics} onPick={(t) => send(t.label, t.id)} disabled={busy} label="Help topics" />
                  ) : configError ? (
                    <p role="alert" className="flex items-center gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
                      <AlertCircleIcon className="size-4 shrink-0" aria-hidden="true" /> {configError}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2" aria-hidden="true">
                      {[7.5, 9, 6.5, 8].map((w, i) => (
                        <span key={i} className="h-9 animate-pulse rounded-full bg-muted" style={{ width: `${w}rem` }} />
                      ))}
                    </div>
                  )}
                </div>
              </li>
              {entries.map((entry, i) =>
                entry.role === "user" ? (
                  <UserBubble key={entry.id} entry={entry} onRetry={() => retry(entry.id)} onEdit={() => editFailed(entry.id)} disabled={busy} />
                ) : (
                  <li key={entry.id} data-last-reply={i === entries.length - 1 ? "" : undefined} className="relative motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300">
                    <AssistantReply entry={entry} />
                  </li>
                ),
              )}
              {busy && (
                <li aria-label="Mushir is writing">
                  <AssistantBubble>
                    <span className="flex h-5 items-center gap-1" aria-hidden="true">
                      {[0, 150, 300].map((d) => (
                        <span key={d} className="size-1.5 rounded-full bg-muted-foreground/70 motion-safe:animate-bounce" style={{ animationDelay: `${d}ms` }} />
                      ))}
                    </span>
                  </AssistantBubble>
                </li>
              )}
              {followUps && followUps.length > 0 && !busy && (
                <li className="pl-10">
                  <Chips topics={followUps} onPick={(t) => send(t.label, t.id)} disabled={busy} label="Related topics" />
                </li>
              )}
            </ol>
          </div>

          <form
            className="border-t border-border bg-background px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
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
                  "inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,color,transform,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:ring-[3px] focus-visible:ring-ring/40",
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

/** The eight-point star of the brand, quietly enclosed: Mushir's avatar. */
function MushirMark({ className, onPrimary = false }: { className?: string; onPrimary?: boolean }) {
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-full", onPrimary ? "bg-primary-foreground/12" : "bg-brand-soft", className)}>
      <svg viewBox="0 0 32 32" className="size-[62%]">
        <rect x="8" y="8" width="16" height="16" rx="2" fill="none" stroke={onPrimary ? "currentColor" : "var(--primary)"} strokeWidth="2.2" />
        <rect x="8" y="8" width="16" height="16" rx="2" fill="none" stroke={onPrimary ? "currentColor" : "var(--primary)"} strokeWidth="2.2" transform="rotate(45 16 16)" />
        <circle cx="16" cy="16" r="3" fill="var(--live)" />
      </svg>
    </span>
  );
}

function AssistantBubble({ children, tone = "default" }: { children: React.ReactNode; tone?: "default" | "deferral" | "limit" }) {
  return (
    <div className="flex items-start gap-2">
      <MushirMark className="mt-0.5 size-8" />
      <div
        className={cn(
          "min-w-0 max-w-[85%] rounded-[1.15rem] rounded-tl-md border px-3.5 py-2.5 text-[0.95rem] leading-relaxed shadow-[0_1px_1px_oklch(0_0_0/0.04)]",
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

function AssistantReply({ entry }: { entry: Extract<Entry, { role: "assistant" }> }) {
  const tone = entry.mode === "deferral" ? "deferral" : entry.mode === "limit" ? "limit" : "default";
  const [lead, ...rest] = entry.mode === "limit" ? entry.text.split("\n\n") : [null, ...entry.text.split("\n\n")];
  const badge = MODE_LABEL[entry.mode];
  return (
    <AssistantBubble tone={tone}>
      {entry.mode === "deferral" && (
        <p className="mb-1.5 flex items-center gap-1.5 text-[0.8rem] font-semibold text-gold">
          <BookOpenTextIcon className="size-4" aria-hidden="true" /> A question for your teachers
        </p>
      )}
      {lead && (
        <p className="mb-2 flex gap-2 rounded-lg bg-warning-soft px-2.5 py-1.5 text-[0.85rem] text-warning">
          <HourglassIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{lead}</span>
        </p>
      )}
      <div className="flex flex-col gap-2">
        {rest.map((para, i) => (
          <p key={i} className="break-words whitespace-pre-wrap">
            {para}
          </p>
        ))}
      </div>
      {entry.links && entry.links.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {entry.links.map((l) => (
            <LinkPill key={l.href} link={l} />
          ))}
        </div>
      )}
      {(entry.sources.length > 0 || badge) && (
        <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-border/70 pt-2 text-[0.75rem] text-muted-foreground">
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
      )}
    </AssistantBubble>
  );
}

function LinkPill({ link }: { link: MushirLink }) {
  const external = /^(mailto:|https?:)/.test(link.href);
  const cls = "inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand-soft px-3.5 text-[0.85rem] font-semibold text-primary transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97]";
  return external ? (
    <a href={link.href} className={cls}>
      {link.label} <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </a>
  ) : (
    <Link href={link.href} className={cls}>
      {link.label} <span aria-hidden="true">→</span>
    </Link>
  );
}

function UserBubble({ entry, onRetry, onEdit, disabled }: { entry: Extract<Entry, { role: "user" }>; onRetry: () => void; onEdit: () => void; disabled: boolean }) {
  const failed = entry.status === "failed";
  return (
    <li className="flex flex-col items-end gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-200" aria-busy={entry.status === "sending"}>
      <div
        className={cn(
          "flow-root max-w-[85%] rounded-[1.15rem] rounded-tr-md bg-primary px-3.5 pt-2 pb-1.5 text-[0.95rem] leading-relaxed text-primary-foreground shadow-[0_1px_1px_oklch(0_0_0/0.04)] transition-opacity duration-300 dark:bg-[color-mix(in_oklab,var(--primary)_30%,var(--card))] dark:text-foreground",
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
        <p role="alert" className="flex flex-wrap items-center justify-end gap-x-2 text-[0.8rem] text-warning">
          <span>{entry.error ?? "Not sent."}</span>
          <button type="button" onClick={onRetry} disabled={disabled} className="rounded-sm font-semibold underline-offset-2 hover:underline disabled:opacity-50">
            Retry
          </button>
          {!entry.topicId && (
            <button type="button" onClick={onEdit} className="rounded-sm font-semibold underline-offset-2 hover:underline">
              Edit
            </button>
          )}
        </p>
      )}
    </li>
  );
}

function Chips({ topics, onPick, disabled, label }: { topics: MushirTopic[]; onPick: (t: MushirTopic) => void; disabled: boolean; label: string }) {
  if (!topics.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {topics.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPick(t)}
            className="inline-flex min-h-9 items-center rounded-full border border-border bg-card px-3.5 text-left text-sm font-medium shadow-card transition-[background-color,transform,opacity] duration-150 hover:bg-accent active:scale-[0.97] disabled:opacity-60"
          >
            {t.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

export type { Entry as MushirEntry };
