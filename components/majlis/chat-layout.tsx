import Link from "next/link";
import { MessagesSquareIcon, PlusIcon, UsersRoundIcon } from "lucide-react";
import type { ConversationSummary } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { KindIcon } from "./space-icon";

/* The Majlis frame: the conversation list on the left (on phones, the list
 * is its own screen) and the open conversation on the right. Fills the
 * screen between the app header and the tab bar. */

const relFmt = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto", style: "short" });
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

export function when(iso: string, now: Date) {
  const diff = now.getTime() - Date.parse(iso);
  if (diff < 60_000) return "now";
  if (diff < 3600_000) return relFmt.format(-Math.round(diff / 60_000), "minute");
  if (diff < 86_400_000) return relFmt.format(-Math.round(diff / 3600_000), "hour");
  if (diff < 7 * 86_400_000) return relFmt.format(-Math.round(diff / 86_400_000), "day");
  return shortDate.format(new Date(iso));
}

export type ConversationLists = { spaces: ConversationSummary[]; groups: ConversationSummary[]; dms: ConversationSummary[] };

function Row({ c, href, active, now }: { c: ConversationSummary; href: string; active: boolean; now: Date }) {
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-16 items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150",
          active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
        )}
      >
        <KindIcon kind={c.kind} name={c.title} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center justify-between gap-2">
            <span className={cn("truncate text-base", c.unread ? "font-bold" : "font-semibold")}>{c.title}</span>
            {c.lastMessage && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(c.lastMessage.at, now)}</span>}
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className={cn("truncate text-sm", c.unread ? "text-foreground" : "text-muted-foreground")}>
              {c.kind === "group" && !c.joined ? `${c.memberCount ?? 0} members · Not joined` : c.lastMessage ? `${c.kind === "dm" ? "" : `${c.lastMessage.author}: `}${c.lastMessage.body}` : (c.description ?? "No messages yet")}
            </span>
            {c.unread > 0 && (
              <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground tabular-nums" aria-label={`${c.unread} unread`}>
                {c.unread > 99 ? "99+" : c.unread}
              </span>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}

export function ConversationList({ lists, activeId, basePath, now, membersHref, newGroupHref, classMessagesHref }: { lists: ConversationLists; activeId: string | null; basePath: string; now: Date; membersHref: string; newGroupHref?: string | null; classMessagesHref?: string | null }) {
  const hrefFor = (id: string) => `${basePath}/${id}`;
  return (
    <nav aria-label="Conversations" className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-16 items-center justify-between gap-2 border-b border-border px-4">
        <h1 className="text-xl font-semibold">The Majlis</h1>
        <Button asChild variant="ghost" size="sm">
          <Link href={membersHref}>
            <UsersRoundIcon aria-hidden="true" /> Members
          </Link>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        <h2 className="px-3 pb-1 text-xs font-bold tracking-wide text-muted-foreground uppercase">Spaces</h2>
        <ul className="flex flex-col gap-0.5">
          {lists.spaces.map((c) => (
            <Row key={c.id} c={c} href={hrefFor(c.id)} active={c.id === activeId} now={now} />
          ))}
        </ul>
        <div className="flex items-center justify-between px-3 pt-5 pb-1">
          <h2 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Groups</h2>
          {newGroupHref && (
            <Link href={newGroupHref} className="inline-flex min-h-9 items-center gap-1 rounded-full px-2 text-sm font-semibold text-primary hover:bg-accent">
              <PlusIcon className="size-4" aria-hidden="true" /> New
            </Link>
          )}
        </div>
        {lists.groups.length ? (
          <ul className="flex flex-col gap-0.5">
            {lists.groups.map((c) => (
              <Row key={c.id} c={c} href={hrefFor(c.id)} active={c.id === activeId} now={now} />
            ))}
          </ul>
        ) : (
          <p className="px-3 py-2 text-sm text-muted-foreground">Groups by field, interest and class will appear here.</p>
        )}
        <h2 className="px-3 pt-5 pb-1 text-xs font-bold tracking-wide text-muted-foreground uppercase">Direct messages</h2>
        {lists.dms.length ? (
          <ul className="flex flex-col gap-0.5">
            {lists.dms.map((c) => (
              <Row key={c.id} c={c} href={hrefFor(c.id)} active={c.id === activeId} now={now} />
            ))}
          </ul>
        ) : (
          <p className="px-3 py-2 text-sm text-muted-foreground">
            Find someone in{" "}
            <Link href={membersHref} className="font-semibold text-primary hover:underline">
              Members
            </Link>{" "}
            and send them a message.
          </p>
        )}
        {classMessagesHref && (
          <Link href={classMessagesHref} className="mx-1 mt-6 flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-border px-3 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground">
            <MessagesSquareIcon className="size-4" aria-hidden="true" /> Class messages with your teachers
          </Link>
        )}
      </div>
    </nav>
  );
}

export function ChatLayout({ list, children, showList }: { list: React.ReactNode; children: React.ReactNode; /** On phones, show the list (index) or the conversation. */ showList: boolean }) {
  return (
    <div className="flex h-[calc(100dvh-4rem-4.25rem-env(safe-area-inset-bottom))] min-h-[28rem] lg:h-dvh">
      <div className={cn("w-full min-w-0 border-border lg:block lg:w-80 lg:shrink-0 lg:border-r", showList ? "block" : "hidden")}>{list}</div>
      <div className={cn("min-w-0 flex-1", showList ? "hidden lg:block" : "block")}>{children}</div>
    </div>
  );
}
