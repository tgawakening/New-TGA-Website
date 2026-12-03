import { cn } from "@/lib/utils";

export { ConversationList, type ConversationLists } from "./conversation-list";

/* The Majlis frame: the conversation list on the left (on phones, the list
 * is its own screen) and the open conversation on the right. Fills the
 * screen between the app header and the tab bar. */

const relFmt = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto", style: "short" });
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/** Relative time ("5 min. ago"), used by the moderation queue. */
export function when(iso: string, now: Date) {
  const diff = now.getTime() - Date.parse(iso);
  if (diff < 60_000) return "now";
  if (diff < 3600_000) return relFmt.format(-Math.round(diff / 60_000), "minute");
  if (diff < 86_400_000) return relFmt.format(-Math.round(diff / 3600_000), "hour");
  if (diff < 7 * 86_400_000) return relFmt.format(-Math.round(diff / 86_400_000), "day");
  return shortDate.format(new Date(iso));
}

export function ChatLayout({ list, children, showList }: { list: React.ReactNode; children: React.ReactNode; /** On phones, show the list (index) or the conversation. */ showList: boolean }) {
  return (
    <div className="flex h-[calc(100dvh-4rem-4.25rem-env(safe-area-inset-bottom))] min-h-[28rem] lg:h-dvh">
      <div className={cn("w-full min-w-0 border-border lg:block lg:w-[21rem] lg:shrink-0 lg:border-r", showList ? "block" : "hidden")}>{list}</div>
      <div className={cn("min-w-0 flex-1", showList ? "hidden lg:block" : "block")}>{children}</div>
    </div>
  );
}
