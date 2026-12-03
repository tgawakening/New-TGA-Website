"use client";

import * as React from "react";
import Link from "next/link";
import { BanIcon, BellOffIcon, EllipsisIcon, GlobeIcon, LinkIcon, MapPinIcon, MessageCircleIcon, PencilIcon } from "lucide-react";
import type { MemberCardData } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { initials } from "./initials";

/* A member's card: who they are, their field and interests, and how to reach
 * them. Compact in the directory grid, full on their profile page. */

export type MemberActions = {
  message: (userId: string) => Promise<string | null>;
  restrict: (userId: string, kind: "BLOCK" | "MUTE", on: boolean) => Promise<string | null>;
};

export function MemberProfileCard({ member, actions, full = false, directoryPath = null }: { member: MemberCardData; actions: MemberActions | null; full?: boolean; /** Links the name to the profile and interests to a filter. */ directoryPath?: string | null }) {
  const hrefFor = directoryPath ? (userId: string) => `${directoryPath}/${userId}` : null;
  const interestHref = directoryPath ? (interest: string) => `${directoryPath}?interest=${encodeURIComponent(interest.toLowerCase())}` : null;
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [state, setState] = React.useState({ blocked: member.blocked, muted: member.muted });
  const name = hrefFor && !full ? (
    <Link href={hrefFor(member.userId)} className="after:absolute after:inset-0 hover:underline">
      {member.name}
    </Link>
  ) : (
    member.name
  );

  return (
    <Card className={cn("relative gap-3", full && "gap-5")}>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-semibold text-accent-foreground", full ? "size-16 text-xl" : "size-12 text-base")}>
          {initials(member.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {full ? <h1 className="text-2xl font-semibold">{name}</h1> : <h3 className="text-lg leading-snug font-semibold">{name}</h3>}
            {member.badge && <Badge tone={member.badge === "Team" ? "gold" : "brand"}>{member.badge}</Badge>}
            {member.isSelf && <Badge tone="outline">You</Badge>}
          </div>
          {member.field && <p className="text-base text-muted-foreground">{member.field}</p>}
          {member.location && (
            <p className="flex items-center gap-1 text-sm text-muted-foreground">
              <MapPinIcon className="size-3.5" aria-hidden="true" /> {member.location}
            </p>
          )}
        </div>
        {actions && !member.isSelf && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={`More options for ${member.name}`} className="relative z-10 inline-flex size-10 items-center justify-center rounded-full text-muted-foreground hover:bg-accent">
                <EllipsisIcon className="size-5" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() =>
                  startTransition(async () => {
                    const problem = await actions.restrict(member.userId, "MUTE", !state.muted);
                    if (problem) setError(problem);
                    else setState((s) => ({ ...s, muted: !s.muted }));
                  })
                }
              >
                <BellOffIcon /> {state.muted ? "Unmute" : "Mute"} <span className="ml-auto text-xs text-muted-foreground">{state.muted ? "" : "Hide their posts"}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  startTransition(async () => {
                    if (!state.blocked && !window.confirm(`Block ${member.name}? Neither of you will be able to message the other, and you won't see each other's posts.`)) return;
                    const problem = await actions.restrict(member.userId, "BLOCK", !state.blocked);
                    if (problem) setError(problem);
                    else setState((s) => ({ ...s, blocked: !s.blocked }));
                  })
                }
                className="text-warning"
              >
                <BanIcon /> {state.blocked ? "Unblock" : "Block"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {member.bio && <p className={cn("text-base whitespace-pre-wrap", !full && "line-clamp-3 text-muted-foreground")}>{member.bio}</p>}

      {member.interests.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Interests">
          {member.interests.map((i) => (
            <li key={i}>
              {interestHref ? (
                <Link href={interestHref(i)} className="relative z-10 inline-flex h-7 items-center rounded-full bg-muted px-2.5 text-sm font-semibold text-muted-foreground hover:bg-accent hover:text-accent-foreground">
                  {i}
                </Link>
              ) : (
                <span className="inline-flex h-7 items-center rounded-full bg-muted px-2.5 text-sm font-semibold text-muted-foreground">{i}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {full && (member.website || member.linkedin) && (
        <div className="flex flex-wrap gap-2">
          {member.website && (
            <Button asChild variant="secondary" size="sm">
              <a href={member.website} target="_blank" rel="noopener noreferrer nofollow">
                <GlobeIcon aria-hidden="true" /> Website
              </a>
            </Button>
          )}
          {member.linkedin && (
            <Button asChild variant="secondary" size="sm">
              <a href={member.linkedin} target="_blank" rel="noopener noreferrer nofollow">
                <LinkIcon aria-hidden="true" /> LinkedIn
              </a>
            </Button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="relative z-10 text-sm text-warning">
          {error}
        </p>
      )}

      {(full || member.isSelf) && actions && (
        <div className="relative z-10 flex flex-wrap gap-2">
          {member.isSelf ? (
            <Button asChild variant="secondary" size="sm">
              <Link href="/account/profile">
                <PencilIcon aria-hidden="true" /> Edit your profile
              </Link>
            </Button>
          ) : state.blocked ? (
            <p className="text-sm text-muted-foreground">You blocked {member.name}. Unblock them to send a message.</p>
          ) : (
            <Button
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const problem = await actions.message(member.userId);
                  if (problem) setError(problem);
                })
              }
            >
              <MessageCircleIcon aria-hidden="true" /> Message
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
