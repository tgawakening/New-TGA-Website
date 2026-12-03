import Link from "next/link";
import { ArrowRightIcon, CalendarPlusIcon, CheckCircle2Icon, Clock3Icon, FolderOpenIcon, NotebookPenIcon, PlayIcon, UserRoundIcon } from "lucide-react";
import type { ClassSummary, LiveClassesData, TaskLink } from "@/lib/classwork/live-classes";
import { TASK_TYPE_LABEL } from "@/lib/classwork/status";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Countdown } from "@/components/app/countdown";
import { EmptyState } from "@/components/app/empty-state";
import { LiveBadge } from "@/components/app/session-card";
import { StarOrnament } from "@/components/app/brand-mark";
import { StatusChip } from "@/components/app/status-chip";
import { JoinButton } from "./live-parts";

/* Live Classes (Part A): three segments. "Live now" exists only while a class
 * is in progress. Everything links to the Session page, the unit the class's
 * task, resources and recording hang off. */

export type LiveSegment = "upcoming" | "live" | "recordings";

const sessionHref = (id: string, tab?: string) => `/classes/${encodeURIComponent(id)}${tab ? `?tab=${tab}` : ""}`;
const taskHref = (id: string) => `/classes/tasks/${encodeURIComponent(id)}`;

function TaskPreview({ task }: { task: TaskLink }) {
  return (
    <Link href={taskHref(task.id)} className="group flex items-center gap-3 rounded-lg border border-border bg-background p-3 transition-colors duration-150 hover:border-primary">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
        <NotebookPenIcon className="size-5" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm text-muted-foreground">This class&apos;s task{task.type ? ` · ${TASK_TYPE_LABEL[task.type]}` : ""}</span>
        <span className="truncate font-semibold">{task.title}</span>
      </span>
      <StatusChip status={task.chip} />
    </Link>
  );
}

function Hero({ item, track }: { item: ClassSummary; track: boolean }) {
  return (
    <Card className="gap-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-muted-foreground">Your next live class · Week {item.week}</p>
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
      {item.tasks[0] ? <TaskPreview task={item.tasks[0]} /> : <p className="rounded-lg bg-muted px-4 py-3 text-base text-muted-foreground">Your teacher will share this class&apos;s task here.</p>}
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

function Thumbnail({ item }: { item: ClassSummary }) {
  const thumb = item.recording?.kind === "bunny" ? item.recording.thumbnail : null;
  return (
    <span className="relative isolate block aspect-video w-full overflow-hidden rounded-t-lg bg-hero text-hero-foreground">
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- Bunny's CDN thumbnail
        <img src={thumb} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-gold-line" />
          <StarOrnament className="size-14" />
          <span className="text-sm font-semibold text-hero-muted">Week {item.week}</span>
        </span>
      )}
      {item.recording ? (
        <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white">
          <PlayIcon className="size-3 fill-current" aria-hidden="true" /> {item.durationMin} min
        </span>
      ) : null}
    </span>
  );
}

/** A past class: one card, one link into the class page. */
function PastCard({ item }: { item: ClassSummary }) {
  const task = item.tasks[0];
  return (
    <li className="flex">
      <Link href={sessionHref(item.id)} className="group flex w-full flex-col overflow-hidden rounded-lg border border-border bg-card shadow-card transition-[border-color,transform,box-shadow] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary hover:shadow-lift">
        <Thumbnail item={item} />
        <span className="flex flex-1 flex-col gap-3 p-4">
          <span className="flex flex-col gap-0.5">
            <span className="text-base leading-snug font-semibold text-pretty group-hover:underline">{item.title}</span>
            <span className="text-sm text-muted-foreground">
              <time dateTime={item.startsAt}>{item.when}</time>
            </span>
          </span>
          <span className="mt-auto flex flex-wrap items-center gap-2">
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
            {task && <StatusChip status={task.chip} />}
            {item.resourceCount > 0 && (
              <Badge tone="neutral">
                <FolderOpenIcon aria-hidden="true" /> {item.resourceCount}
                <span className="sr-only">{item.resourceCount === 1 ? " resource" : " resources"}</span>
              </Badge>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}

export function LiveClassesView({ data, segment, basePath = "/classes", track = true }: { data: LiveClassesData; segment: LiveSegment; basePath?: string; track?: boolean }) {
  const segments: { id: LiveSegment; label: string; count?: number }[] = [
    ...(data.live.length ? [{ id: "live" as const, label: "Live now", count: data.live.length }] : []),
    { id: "upcoming", label: "Upcoming" },
    { id: "recordings", label: "Past classes & recordings" },
  ];
  const active = segment === "live" && !data.live.length ? "upcoming" : segment;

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
                  {item.tasks[0] && <TaskPreview task={item.tasks[0]} />}
                </Card>
              ))}
            </section>
          )}

          {active === "upcoming" && (
            <section aria-label="Upcoming" className="flex flex-col gap-5">
              {data.next ? <Hero item={data.next} track={track} /> : (
                <Card>
                  <EmptyState illustration="calendar" title="No live class is booked yet. New classes appear here as soon as they are scheduled." />
                </Card>
              )}
              {data.upcoming.length > 0 && (
                <div>
                  <h2 className="mb-3 text-xl font-semibold">Later</h2>
                  <ul className="flex flex-col gap-3">
                    {data.upcoming.map((item) => (
                      <UpcomingRow key={item.id} item={item} />
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {active === "recordings" && (
            <section aria-label="Recordings and past classes" className="flex flex-col gap-8">
              {data.past.length ? (
                data.past.map((group) => (
                  <section key={group.week} aria-labelledby={`week-${group.week}`}>
                    <h2 id={`week-${group.week}`} className="mb-3 text-xl font-semibold">
                      {group.label}
                    </h2>
                    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {group.classes.map((item) => (
                        <PastCard key={item.id} item={item} />
                      ))}
                    </ul>
                  </section>
                ))
              ) : (
                <Card>
                  <EmptyState illustration="path" title="Past classes and their recordings will collect here after each class." />
                </Card>
              )}
              {data.extras.length > 0 && (
                <section aria-labelledby="extras">
                  <h2 id="extras" className="mb-3 text-xl font-semibold">
                    More recordings
                  </h2>
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {data.extras.map((r) => (
                      <li key={r.id} className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 shadow-card">
                        <PlayIcon className="size-5 shrink-0 text-primary" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{r.title}</span>
                          <span className="text-sm text-muted-foreground">Added {r.added}</span>
                        </span>
                        {r.recording.watched && <CheckCircle2Icon className="size-5 text-success" aria-label="Watched" />}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
