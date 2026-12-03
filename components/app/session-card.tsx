import Link from "next/link";
import { ArrowUpRightIcon, Clock3Icon, RadioIcon, UsersRoundIcon } from "lucide-react";
import type { ClassItem } from "@/lib/today/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

  // The feature variant is the page's opening moment: the quiet hero panel
  // (ivory in light, charcoal in dark) with a gold top rule, the title in the
  // display serif. Colour comes from the one primary action, not the ground.
  return (
    <section
      className={cn(
        "relative isolate overflow-hidden rounded-[20px] bg-hero p-7 text-hero-foreground shadow-lift ring-1 ring-hero-rule sm:p-10 lg:p-12",
        live && "ring-live/60",
      )}
    >
      <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-[3px]", live ? "bg-live" : "bg-gold-line")} />
      <HeroField />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[0.8125rem] font-semibold tracking-[0.1em] text-hero-muted uppercase">
          <RadioIcon className="size-4" aria-hidden="true" />
          {eyebrow ?? "Your next live class"}
        </p>
        {live && <LiveBadge />}
      </div>
      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-end lg:gap-12">
        <div className="flex min-w-0 flex-col gap-4">
          <h2 className="font-display text-[2.125rem] leading-[1.06] font-semibold tracking-[-0.02em] text-balance sm:text-5xl">{session.title}</h2>
          <p className="text-lg text-hero-muted">
            <time dateTime={session.startsAt} className="text-hero-foreground">{session.when}</time> · {session.durationMin} minutes
          </p>
        </div>
        <div className="flex flex-col gap-5 lg:border-l lg:border-hero-rule lg:pl-10">
          {!live && (
            <div className="flex items-baseline gap-3">
              <Countdown startsAt={session.startsAt} notify className="font-display text-5xl font-medium tracking-[-0.02em] tabular-nums" />
              <span className="text-base text-hero-muted" aria-hidden="true">
                to go
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <Button
              asChild
              size="lg"
              variant={live || session.joinable ? "live" : "default"}
            >
              <Link href={session.href} {...linkProps}>
                {label}
                {external && <ArrowUpRightIcon aria-hidden="true" />}
              </Link>
            </Button>
            {!session.joinable && !live && <span className="text-sm text-hero-muted">Joining opens {JOIN_OPENS_MINUTES_BEFORE} minutes before the start.</span>}
          </div>
        </div>
      </div>
    </section>
  );
}

/** One very quiet geometric field behind the hero: the brand's eight-point star. Decorative. */
export function HeroField() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className="pointer-events-none absolute -top-[30%] -right-[8%] -z-10 size-[28rem] opacity-[0.08]">
      <g fill="none" stroke="currentColor" strokeWidth="0.5">
        <rect x="20" y="20" width="60" height="60" />
        <rect x="20" y="20" width="60" height="60" transform="rotate(45 50 50)" />
        <circle cx="50" cy="50" r="42" />
        <circle cx="50" cy="50" r="14" />
      </g>
    </svg>
  );
}
