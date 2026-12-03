"use client";

import * as React from "react";
import Link from "next/link";
import { MessagesSquareIcon, PlusIcon, SearchIcon, UsersRoundIcon, XIcon } from "lucide-react";
import type { ConversationSummary } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { KindIcon } from "./space-icon";
import { stamp, useTimeZone } from "./time";

/* The conversation list: search, quick filters, then spaces, groups and
 * direct messages. Filtering is local to what the server already listed for
 * this member; it never widens what they can see. */

export type ConversationLists = { spaces: ConversationSummary[]; groups: ConversationSummary[]; dms: ConversationSummary[] };

type Filter = "all" | "unread" | "spaces" | "groups" | "dms";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "spaces", label: "Spaces" },
  { id: "groups", label: "Groups" },
  { id: "dms", label: "Direct" },
];

function Row({ c, href, active, now }: { c: ConversationSummary; href: string; active: boolean; now: Date }) {
  const tz = useTimeZone();
  const preview =
    c.kind === "group" && !c.joined ? `${c.memberCount ?? 0} members · Not joined`
    : c.lastMessage ? `${c.kind === "dm" ? "" : `${c.lastMessage.author.split(" ")[0]}: `}${c.lastMessage.body}`
    : (c.description ?? "No messages yet");
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex min-h-[4.25rem] items-center gap-3 rounded-xl px-3 py-2.5 outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/40",
          active ? "bg-accent text-accent-foreground before:absolute before:inset-y-3 before:left-0 before:w-[3px] before:rounded-full before:bg-primary" : "hover:bg-accent/55 active:bg-accent/80",
        )}
      >
        <KindIcon kind={c.kind} name={c.title} className="size-11" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn("truncate text-[0.95rem]", c.unread ? "font-bold" : "font-semibold")}>{c.title}</span>
            {c.lastMessage && <span className={cn("shrink-0 text-xs tabular-nums", c.unread ? "font-semibold text-primary" : "text-muted-foreground")}>{stamp(c.lastMessage.at, now, tz)}</span>}
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className={cn("truncate text-sm", c.unread ? "text-foreground" : "text-muted-foreground")}>{preview}</span>
            {c.unread > 0 && (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[0.7rem] font-bold text-primary-foreground tabular-nums motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-200" aria-label={`${c.unread} unread`}>
                {c.unread > 99 ? "99+" : c.unread}
              </span>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="pt-4 first:pt-1">
      <div className="flex min-h-8 items-center justify-between px-3 pb-1">
        <h2 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function ConversationList({ lists, activeId, basePath, now, membersHref, newGroupHref, classMessagesHref }: { lists: ConversationLists; activeId: string | null; basePath: string; now: Date; membersHref: string; newGroupHref?: string | null; classMessagesHref?: string | null }) {
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("all");
  const hrefFor = (id: string) => `${basePath}/${id}`;
  const q = query.trim().toLocaleLowerCase();
  const keep = (c: ConversationSummary) =>
    (filter !== "unread" || c.unread > 0) &&
    (!q || c.title.toLocaleLowerCase().includes(q) || (c.lastMessage?.body.toLocaleLowerCase().includes(q) ?? false) || (c.description?.toLocaleLowerCase().includes(q) ?? false));
  const show = (section: Exclude<Filter, "all" | "unread">) => filter === "all" || filter === "unread" || filter === section;
  const spaces = show("spaces") ? lists.spaces.filter(keep) : [];
  const groups = show("groups") ? lists.groups.filter(keep) : [];
  const dms = show("dms") ? lists.dms.filter(keep) : [];
  const narrowed = Boolean(q) || filter !== "all";
  const unreadTotal = [...lists.spaces, ...lists.groups, ...lists.dms].reduce((n, c) => n + (c.unread > 0 ? 1 : 0), 0);
  const nothing = narrowed && !spaces.length && !groups.length && !dms.length;
  const rows = (list: ConversationSummary[]) => (
    <ul className="flex flex-col gap-0.5">
      {list.map((c) => (
        <Row key={c.id} c={c} href={hrefFor(c.id)} active={c.id === activeId} now={now} />
      ))}
    </ul>
  );

  return (
    <nav aria-label="Conversations" className="flex h-full min-h-0 flex-col bg-sidebar/60">
      <div className="flex flex-col gap-3 border-b border-border px-4 pt-4 pb-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-semibold tracking-tight">The Majlis</h1>
          <Button asChild variant="ghost" size="sm">
            <Link href={membersHref}>
              <UsersRoundIcon aria-hidden="true" /> Members
            </Link>
          </Button>
        </div>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="majlis-search" className="sr-only">
            Search conversations
          </label>
          <input
            id="majlis-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
            placeholder="Search conversations"
            autoComplete="off"
            className="h-10 w-full rounded-full border border-input bg-background pr-9 pl-9 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="absolute top-1/2 right-1.5 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent">
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div role="group" aria-label="Show" className="-mx-1 flex gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[0.78rem] font-semibold transition-colors duration-150",
                filter === f.id ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {f.label}
              {f.id === "unread" && unreadTotal > 0 && <span className={cn("rounded-full px-1.5 text-[0.7rem] tabular-nums", filter === f.id ? "bg-primary-foreground/20" : "bg-muted")}>{unreadTotal}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {nothing ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground" role="status">
            {filter === "unread" && !q ? "No unread conversations." : "No conversations match."}
          </p>
        ) : (
          <>
            {spaces.length > 0 && <Section title="Spaces">{rows(spaces)}</Section>}
            {show("groups") && (groups.length > 0 || !narrowed) && (
              <Section
                title="Groups"
                action={
                  newGroupHref && (
                    <Link href={newGroupHref} className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-sm font-semibold text-primary hover:bg-accent">
                      <PlusIcon className="size-4" aria-hidden="true" /> New
                    </Link>
                  )
                }
              >
                {groups.length ? rows(groups) : <p className="px-3 py-2 text-sm text-muted-foreground">Groups by field, interest and class will appear here.</p>}
              </Section>
            )}
            {show("dms") && (dms.length > 0 || !narrowed) && (
              <Section title="Direct messages">
                {dms.length ? (
                  rows(dms)
                ) : (
                  <p className="px-3 py-2 text-sm text-muted-foreground">
                    Find someone in{" "}
                    <Link href={membersHref} className="font-semibold text-primary hover:underline">
                      Members
                    </Link>{" "}
                    and send them a message.
                  </p>
                )}
              </Section>
            )}
          </>
        )}
        {classMessagesHref && !narrowed && (
          <Link href={classMessagesHref} className="mx-1 mt-6 mb-2 flex min-h-11 items-center gap-2 rounded-xl border border-dashed border-border px-3 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground">
            <MessagesSquareIcon className="size-4" aria-hidden="true" /> Class messages with your teachers
          </Link>
        )}
      </div>
    </nav>
  );
}
