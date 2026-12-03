import Link from "next/link";
import { ArrowRightIcon, MessagesSquareIcon, PlusIcon, UsersIcon } from "lucide-react";
import type { ClassDiscussion } from "@/lib/majlis/class-group";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/app/empty-state";
import { initials } from "@/components/majlis/initials";

/* The session page's Discussion tab: a window onto the class's Majlis group
 * (its cohort group), with the latest messages and a way in. Everything shown
 * was already filtered by the Majlis policy on the server. */

const timeFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "numeric", minute: "2-digit" });

export function ClassDiscussionPanel({ data, majlisBase = "/majlis" }: { data: ClassDiscussion; majlisBase?: string }) {
  if (data.state === "closed") {
    return (
      <Card>
        <EmptyState
          illustration="conversation"
          title={data.banned ? "Your access to the Majlis has been paused by a moderator, so class discussions are closed to you for now." : "Class discussions open once your enrolment is confirmed."}
        />
      </Card>
    );
  }
  if (data.state === "none") {
    return (
      <Card>
        <EmptyState illustration="conversation" title={data.canStart ? "This class has no discussion group yet. Start one in the Majlis and its students will find it here." : "Your class hasn't got a discussion group yet. When the team opens one, you'll find it here."} />
        {data.canStart && (
          <Button asChild className="self-center">
            <Link href={data.startHref}>
              <PlusIcon aria-hidden="true" /> Start the class discussion
            </Link>
          </Button>
        )}
      </Card>
    );
  }
  const href = `${majlisBase}/${encodeURIComponent(data.id)}`;
  return (
    <Card className="gap-5">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-accent-foreground" aria-hidden="true">
          <MessagesSquareIcon className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">{data.title}</h2>
          <p className="text-base text-muted-foreground">{data.description ?? "Your class's conversation in the Majlis."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.memberCount != null && (
            <Badge tone="outline">
              <UsersIcon aria-hidden="true" /> {data.memberCount}
            </Badge>
          )}
          {data.unread > 0 && <Badge tone="brand">{data.unread} new</Badge>}
        </div>
      </div>

      {data.recent.length ? (
        <ol className="flex flex-col gap-3" aria-label="Latest messages">
          {data.recent.map((m) => (
            <li key={m.id} className="flex gap-3">
              <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-accent-foreground">
                {initials(m.author.name)}
              </span>
              <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-border bg-background px-3.5 py-2.5">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-semibold">{m.mine ? "You" : m.author.name}</span>
                  {m.author.badge && <span className="text-xs font-semibold text-primary">{m.author.badge}</span>}
                  <time dateTime={m.createdAt} className="text-xs text-muted-foreground">
                    {timeFmt.format(new Date(m.createdAt))}
                  </time>
                </p>
                <p className="line-clamp-3 text-base whitespace-pre-wrap break-words">{m.body}</p>
                {m.replyCount > 0 && (
                  <p className="mt-1 text-sm font-semibold text-primary">
                    {m.replyCount} {m.replyCount === 1 ? "reply" : "replies"}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rounded-lg bg-muted px-4 py-3 text-base text-muted-foreground">No messages yet. Be the first to say something about this class.</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button asChild>
          <Link href={href}>
            Open the class discussion <ArrowRightIcon aria-hidden="true" />
          </Link>
        </Button>
        {!data.joined && <p className="text-sm text-muted-foreground">Join the group there to post and reply.</p>}
      </div>
    </Card>
  );
}
