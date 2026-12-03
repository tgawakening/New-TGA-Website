import Link from "next/link";
import { ArrowUpRightIcon, Clock3Icon, RadioIcon, UsersRoundIcon } from "lucide-react";
import type { ClassItem } from "@/lib/today/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Countdown } from "./countdown";
import { JOIN_OPENS_MINUTES_BEFORE } from "@/lib/lms/join-window";

export function LiveBadge() {
  return (
    <Badge tone="live">
      <span aria-hidden="true" className="size-2 rounded-full bg-live-foreground motion-safe:animate-[app-live-pulse_1.6s_ease-in-out_infinite]" />
      Live now
    </Badge>
  );
}

/**
 * The next live class, large (the student's headline card), or a compact row
 * in a list (teacher and staff). `actionLabel` names the primary button.
 */
export function SessionCard({
  session,
  variant = "feature",
  actionLabel,
  external = false,
  eyebrow,
}: {
  session: ClassItem;
  variant?: "feature" | "row";
  actionLabel?: string;
  /** The join route opens Zoom: a new tab. */
  external?: boolean;
  eyebrow?: string;
}) {
  const live = session.phase === "live";
  const label = actionLabel ?? (live ? "Join now" : session.joinable ? "Join class" : "See schedule");
  const linkProps = external ? { target: "_blank", rel: "noopener noreferrer" } : {};

  if (variant === "row") {
    return (
      <li className={cn("grid grid-cols-[4.5rem_1fr] items-center gap-x-4 gap-y-3 rounded-md border border-border bg-card p-4 sm:grid-cols-[5rem_1fr_auto]", live && "border-live")}>
        <div className="flex flex-col">
          <span className="text-lg font-semibold tabular-nums">{session.time}</span>
          <span className="text-sm text-muted-foreground">{session.durationMin} min</span>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-base font-semibold text-pretty">{session.title}</span>
          {session.cohort && (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <UsersRoundIcon className="size-3.5" aria-hidden="true" /> {session.cohort}
            </span>
          )}
        </div>
        <div className="col-span-2 flex items-center justify-between gap-3 border-t border-border pt-3 sm:col-span-1 sm:justify-end sm:border-0 sm:pt-0">
          {live ? (
            <LiveBadge />
          ) : session.phase === "past" ? (
            <Badge>Finished</Badge>
          ) : session.phase === "cancelled" ? (
            <Badge tone="warning">Cancelled</Badge>
          ) : (
            <Badge tone="outline">
              <Clock3Icon aria-hidden="true" />
              <Countdown startsAt={session.startsAt} />
            </Badge>
          )}
          <Button asChild size="sm" variant={live ? "live" : "secondary"} className="min-h-11">
            <Link href={session.href} {...linkProps}>
              {label}
              <span className="sr-only">: {session.title}</span>
            </Link>
          </Button>
        </div>
      </li>
    );
  }

  return (
    <Card className={cn("relative overflow-hidden", live && "border-live")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <RadioIcon className="size-4 text-primary" aria-hidden="true" />
          {eyebrow ?? "Your next live class"}
        </p>
        {live && <LiveBadge />}
      </div>
      <h3 className="text-2xl leading-tight font-semibold text-balance">{session.title}</h3>
      <p className="text-base text-muted-foreground">
        <time dateTime={session.startsAt}>{session.when}</time> · {session.durationMin} minutes
      </p>
      {!live && (
        <div className="flex items-end gap-3">
          <Countdown startsAt={session.startsAt} notify className="text-4xl font-semibold tracking-tight text-foreground" />
          <span className="pb-1.5 text-base text-muted-foreground" aria-hidden="true">
            to go
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button asChild size="lg" variant={live ? "live" : session.joinable ? "default" : "secondary"}>
          <Link href={session.href} {...linkProps}>
            {label}
            {external && <ArrowUpRightIcon aria-hidden="true" />}
          </Link>
        </Button>
        {!session.joinable && !live && <span className="text-sm text-muted-foreground">Joining opens {JOIN_OPENS_MINUTES_BEFORE} minutes before the start.</span>}
      </div>
    </Card>
  );
}
