import Link from "next/link";
import { ArrowRightIcon, CalendarPlusIcon, CheckCircle2Icon, ChevronRightIcon, Clock3Icon, FolderOpenIcon, LayoutGridIcon, ListIcon, PlayIcon, UserRoundIcon, VideoIcon } from "lucide-react";
import type { ClassSummary, LiveClassesData, RecordingExtra, RecordingInfo } from "@/lib/classwork/live-classes";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Countdown } from "@/components/app/countdown";
import { EmptyState } from "@/components/app/empty-state";
import { LiveBadge } from "@/components/app/session-card";
import { VineOrnament } from "@/components/app/brand-mark";
import { JoinButton } from "./live-parts";

/* Live Classes (Part A): three segments. "Live now" exists only while a class
 * is in progress. Every card links to a page (the class page, or a recording's
 * own page); the task, resources, recording and notes live there, never
 * inline in these lists. */

export type LiveSegment = "upcoming" | "live" | "recordings";
export type PastLayout = "grid" | "list";

const sessionHref = (id: string) => `/classes/${encodeURIComponent(id)}`;
const recordingHref = (id: string) => `/classes/recordings/${encodeURIComponent(id)}`;

function Hero({ item, track }: { item: ClassSummary; track: boolean }) {
  return (
    <Card className="gap-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-muted-foreground">Next live class · Week {item.week}</p>
        <Badge tone="outline">
          <UserRoundIcon aria-hidden="true" /> {item.teacher}
        </Badge>
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="text-3xl leading-tight font-bold tracking-tight text-balance">{item.title}</h2>
        <p className="text-lg text-muted-foreground">
          <time dateTime={item.startsAt}>{item.when}</time> · {item.durationMin} minutes
        </p>
      </div>
      <p className="flex items-end gap-3">
        <Countdown startsAt={item.startsAt} notify={track} className="text-5xl font-semibold tracking-tight" />
        <span className="pb-2 text-lg text-muted-foreground" aria-hidden="true">
          to go
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <JoinButton href={item.joinHref} startsAt={item.startsAt} track={track} />
        <Button asChild variant="secondary" size="lg">
          <a href={`/api/classwork/sessions/${encodeURIComponent(item.id)}/ics`}>
            <CalendarPlusIcon aria-hidden="true" /> Add to calendar
          </a>
        </Button>
        <Button asChild variant="ghost" size="lg">
          <Link href={sessionHref(item.id)}>
            Class page <ArrowRightIcon aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </Card>
  );
}

function UpcomingRow({ item }: { item: ClassSummary }) {
  return (
    <li>
      <Link href={sessionHref(item.id)} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border bg-card p-4 shadow-card transition-colors duration-150 hover:border-primary">
        <span className="w-24 shrink-0">
          <span className="block text-lg font-semibold tabular-nums">{item.time}</span>
          <span className="text-sm text-muted-foreground">Week {item.week}</span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold">{item.title}</span>
          <span className="text-sm text-muted-foreground">
            <time dateTime={item.startsAt}>{item.when}</time> · {item.teacher}
          </span>
        </span>
        <Badge tone="outline">
          <Clock3Icon aria-hidden="true" />
          <Countdown startsAt={item.startsAt} />
        </Badge>
      </Link>
    </li>
  );
}

/* ---------- Past Classes: one list of classes and recordings ---------- */

type PastItem = {
  key: string;
  href: string;
  title: string;
  /** ISO date the list is sorted by (newest first). */
  at: string;
  date: string;
  label: string;
  recording: RecordingInfo | null;
  durationMin: number | null;
  resourceCount: number;
};

function pastItems(data: LiveClassesData): PastItem[] {
  const classes: PastItem[] = data.past.flatMap((group) =>
    group.classes.map((item) => ({
      key: `class-${item.id}`,
      href: sessionHref(item.id),
      title: item.title,
      at: item.startsAt,
      date: item.when,
      label: `Week ${item.week}`,
      recording: item.recording,
      durationMin: item.durationMin,
      resourceCount: item.resourceCount,
    })),
  );
  const extras: PastItem[] = data.extras.map((item: RecordingExtra) => ({
    key: `recording-${item.id}`,
    href: recordingHref(item.id),
    title: item.title,
    at: item.addedAt,
    date: `Added ${item.added}`,
    label: "Recording",
    recording: item.recording,
    durationMin: null,
    resourceCount: 0,
  }));
  return [...classes, ...extras].sort((a, b) => b.at.localeCompare(a.at));
}

/** A clear, high-contrast play button over a thumbnail. Decorative: the card is the link. */
function PlayAffordance({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex items-center justify-center rounded-full bg-white text-hero shadow-[0_6px_20px_-6px_rgb(0_0_0/0.55)] ring-1 ring-black/10 transition-transform duration-150 ease-out group-hover:scale-105",
        size === "md" ? "size-14" : "size-9",
      )}
    >
      <PlayIcon className={cn("fill-current", size === "md" ? "ml-0.5 size-6" : "ml-px size-4")} />
    </span>
  );
}

/** The thumbnail: Bunny's frame when there is one, otherwise a soft brand wash
 * with a faint vine line. A play button only when there is something to play. */
function Thumbnail({ item, compact = false }: { item: PastItem; compact?: boolean }) {
  const thumb = item.recording?.kind === "bunny" ? item.recording.thumbnail : null;
  return (
    <span className={cn("relative isolate block overflow-hidden bg-hero text-hero-foreground", compact ? "aspect-video w-28 shrink-0 rounded-md sm:w-36" : "aspect-video w-full rounded-t-lg")}>
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- Bunny's CDN thumbnail
        <img src={thumb} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <>
          <span aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(120%_90%_at_100%_0%,color-mix(in_oklab,var(--primary)_55%,transparent),transparent_65%),radial-gradient(90%_80%_at_0%_100%,color-mix(in_oklab,var(--gold)_22%,transparent),transparent_70%)]" />
          <VineOrnament className="absolute inset-0 h-full w-full text-hero-foreground opacity-[0.14]" />
          {!compact && <span className="absolute bottom-3 left-3 text-sm font-semibold text-hero-muted">{item.label}</span>}
        </>
      )}
      {item.recording ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <PlayAffordance size={compact ? "sm" : "md"} />
        </span>
      ) : (
        <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <span className={cn("flex items-center justify-center rounded-full bg-black/25 text-hero-foreground ring-1 ring-white/20", compact ? "size-9" : "size-12")}>
            <VideoIcon className={compact ? "size-4" : "size-5"} />
          </span>
        </span>
      )}
      {item.recording && item.durationMin && !compact ? (
        <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white">{item.durationMin} min</span>
      ) : null}
    </span>
  );
}

function PastBadges({ item }: { item: PastItem }) {
  return (
    <>
      {item.recording ? (
        item.recording.watched ? (
          <Badge tone="success">
            <CheckCircle2Icon aria-hidden="true" /> Watched
          </Badge>
        ) : (
          <Badge tone="brand">
            <PlayIcon aria-hidden="true" /> Recording ready
          </Badge>
        )
      ) : (
        <Badge tone="outline">No recording yet</Badge>
      )}
      {item.resourceCount > 0 && (
        <Badge tone="neutral">
          <FolderOpenIcon aria-hidden="true" /> {item.resourceCount}
          <span className="sr-only">{item.resourceCount === 1 ? " resource" : " resources"}</span>
        </Badge>
      )}
    </>
  );
}

function PastCard({ item }: { item: PastItem }) {
  return (
    <li className="flex">
      <Link href={item.href} className="group flex w-full flex-col overflow-hidden rounded-lg border border-border bg-card shadow-card transition-[border-color,transform,box-shadow] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary hover:shadow-lift">
        <Thumbnail item={item} />
        <span className="flex flex-1 flex-col gap-3 p-4">
          <span className="flex flex-col gap-0.5">
            <span className="text-base leading-snug font-semibold text-pretty group-hover:underline">{item.title}</span>
            <span className="text-sm text-muted-foreground">
              <time dateTime={item.at}>{item.date}</time>
            </span>
          </span>
          <span className="mt-auto flex flex-wrap items-center gap-2">
            <PastBadges item={item} />
          </span>
        </span>
      </Link>
    </li>
  );
}

function PastRow({ item }: { item: PastItem }) {
  return (
    <li>
      <Link href={item.href} className="group flex items-center gap-4 p-3 transition-colors duration-150 hover:bg-muted sm:p-4">
        <Thumbnail item={item} compact />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex flex-col">
            <span className="text-base leading-snug font-semibold text-pretty group-hover:underline">{item.title}</span>
            <span className="text-sm text-muted-foreground">
              {item.label} · <time dateTime={item.at}>{item.date}</time>
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <PastBadges item={item} />
          </span>
        </span>
        <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}

function LayoutToggle({ basePath, layout }: { basePath: string; layout: PastLayout }) {
  const options: { id: PastLayout; label: string; icon: React.ReactNode }[] = [
    { id: "grid", label: "Grid", icon: <LayoutGridIcon className="size-4" aria-hidden="true" /> },
    { id: "list", label: "List", icon: <ListIcon className="size-4" aria-hidden="true" /> },
  ];
  return (
    <nav aria-label="Past classes layout">
      <ul className="flex gap-1 rounded-full border border-border bg-muted p-1">
        {options.map((option) => (
          <li key={option.id}>
            <Link
              href={`${basePath}?view=recordings${option.id === "list" ? "&layout=list" : ""}`}
              scroll={false}
              aria-current={layout === option.id ? "true" : undefined}
              className={cn(
                "flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors duration-150",
                layout === option.id ? "bg-card shadow-card" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.icon}
              {option.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function LiveClassesView({ data, segment, layout = "grid", basePath = "/classes", track = true }: { data: LiveClassesData; segment: LiveSegment; layout?: PastLayout; basePath?: string; track?: boolean }) {
  const segments: { id: LiveSegment; label: string; count?: number }[] = [
    ...(data.live.length ? [{ id: "live" as const, label: "Live now", count: data.live.length }] : []),
    { id: "upcoming", label: "Upcoming" },
    { id: "recordings", label: "Past Classes" },
  ];
  const active = segment === "live" && !data.live.length ? "upcoming" : segment;
  const past = active === "recordings" ? pastItems(data) : [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Your classes</h1>
        <p className="text-lg text-muted-foreground">Join live sessions, watch recordings and hand in each class&apos;s task. Times are in your time zone ({data.zone}).</p>
      </header>

      {!data.allowed ? (
        <Card>
          <EmptyState illustration="path" title="Live classes open as soon as your enrolment is confirmed." action={{ label: "Check my registration", href: "/dashboard" }} />
        </Card>
      ) : (
        <>
          <nav aria-label="Classes" className="-mx-1 overflow-x-auto px-1">
            <ul className="flex w-max gap-1 rounded-full border border-border bg-muted p-1">
              {segments.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`${basePath}?view=${s.id}`}
                    aria-current={active === s.id ? "page" : undefined}
                    className={cn("flex min-h-11 items-center gap-2 rounded-full px-4 text-base font-semibold whitespace-nowrap transition-colors duration-150", active === s.id ? "bg-card shadow-card" : "text-muted-foreground hover:text-foreground")}
                  >
                    {s.id === "live" && <span aria-hidden="true" className="size-2.5 rounded-full bg-live motion-safe:animate-[app-live-pulse_1.6s_ease-in-out_infinite]" />}
                    {s.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {active === "live" && (
            <section aria-label="Live now" className="flex flex-col gap-4">
              {data.live.map((item) => (
                <Card key={item.id} className="gap-4 border-live sm:p-7">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <LiveBadge />
                    <span className="text-sm text-muted-foreground">
                      Started {item.time} · {item.teacher}
                    </span>
                  </div>
                  <h2 className="text-3xl leading-tight font-bold text-balance">{item.title}</h2>
                  <div className="flex flex-wrap gap-3">
                    <JoinButton href={item.joinHref} startsAt={item.startsAt} live track={track} />
                    <Button asChild variant="ghost" size="lg">
                      <Link href={sessionHref(item.id)}>
                        Class page <ArrowRightIcon aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                </Card>
              ))}
            </section>
          )}

          {/* 0 or 1 upcoming class: the next-class card alone. 2 or more: the
              card, then the rest under "Upcoming classes". */}
          {active === "upcoming" && (
            <section aria-label="Upcoming" className="flex flex-col gap-5">
              {data.next ? (
                <Hero item={data.next} track={track} />
              ) : (
                <Card>
                  <EmptyState illustration="calendar" title="No live class is booked yet. New classes appear here as soon as they are scheduled." />
                </Card>
              )}
              {data.next && data.upcoming.length > 0 && (
                <section aria-labelledby="upcoming-classes">
                  <h2 id="upcoming-classes" className="mb-3 text-xl font-semibold">
                    Upcoming classes
                  </h2>
                  <ul className="flex flex-col gap-3">
                    {data.upcoming.map((item) => (
                      <UpcomingRow key={item.id} item={item} />
                    ))}
                  </ul>
                </section>
              )}
            </section>
          )}

          {active === "recordings" && (
            <section aria-labelledby="past-classes" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="past-classes" className="text-2xl font-semibold">
                  Past Classes
                </h2>
                {past.length > 0 && <LayoutToggle basePath={basePath} layout={layout} />}
              </div>
              {!past.length ? (
                <Card>
                  <EmptyState illustration="path" title="Past classes and their recordings will collect here after each class." />
                </Card>
              ) : layout === "list" ? (
                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card shadow-card">
                  {past.map((item) => (
                    <PastRow key={item.key} item={item} />
                  ))}
                </ul>
              ) : (
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {past.map((item) => (
                    <PastCard key={item.key} item={item} />
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
