import Link from "next/link";
import { ArrowLeftIcon, CalendarPlusIcon, Clock3Icon, MessagesSquareIcon, UserRoundIcon } from "lucide-react";
import type { SessionPageData } from "@/lib/classwork/live-classes";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/app/empty-state";
import { LiveBadge } from "@/components/app/session-card";
import { StatusChip } from "@/components/app/status-chip";
import { FileTile } from "@/components/files/file-tile";
import { JoinButton, RecordingPlayer } from "./live-parts";

/* The Session (class) page: the unit everything hangs off. Header (title,
 * date, teacher), then tabs Overview, Task, Resources, Recording, Discussion.
 * The Discussion tab shows the class's Majlis group (lib/majlis/class-group),
 * passed in already filtered by the Majlis policy. */

export type SessionTab = "overview" | "task" | "resources" | "recording" | "discussion";
export const SESSION_TABS: { id: SessionTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "task", label: "Task" },
  { id: "resources", label: "Resources" },
  { id: "recording", label: "Recording" },
  { id: "discussion", label: "Discussion" },
];

export function SessionView({ data, tab, taskPanel, discussion = null, basePath, track = true }: { data: SessionPageData; tab: SessionTab; taskPanel: React.ReactNode; discussion?: React.ReactNode; basePath: string; track?: boolean }) {
  const s = data.summary;
  const upcoming = s.phase === "upcoming" || s.phase === "live";
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3">
        <Link href="/classes" className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-sm text-sm font-semibold text-primary hover:underline">
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Live Classes
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">Week {s.week}</Badge>
          {s.phase === "live" && <LiveBadge />}
          {s.phase === "past" && <Badge tone="outline">Took place</Badge>}
        </div>
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">{s.title}</h1>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-lg text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Clock3Icon className="size-4" aria-hidden="true" />
            <time dateTime={s.startsAt}>{s.when}</time> · {s.durationMin} min
          </span>
          <span className="inline-flex items-center gap-1.5">
            <UserRoundIcon className="size-4" aria-hidden="true" /> {s.teacher}
          </span>
        </p>
      </header>

      <nav aria-label="Class sections" className="-mx-1 overflow-x-auto border-b border-border px-1">
        <ul className="flex w-max gap-1">
          {SESSION_TABS.map((t) => {
            const count = t.id === "task" ? s.tasks.length : t.id === "resources" ? data.resources.length : 0;
            return (
              <li key={t.id}>
                <Link
                  href={`${basePath}?tab=${t.id}`}
                  aria-current={tab === t.id ? "page" : undefined}
                  className={cn("relative flex min-h-12 items-center gap-2 px-4 text-base font-semibold whitespace-nowrap transition-colors duration-150", tab === t.id ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  {t.label}
                  {count > 0 && <span className="rounded-full bg-muted px-1.5 text-xs">{count}</span>}
                  {tab === t.id && <span aria-hidden="true" className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-primary" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <h2 className="text-xl font-semibold">{upcoming ? "Getting ready" : "After the class"}</h2>
            <p className="text-lg text-muted-foreground">
              {upcoming
                ? "Join from here when it is time. Your task and any resources for this class are in the tabs above."
                : s.recording
                  ? "Watch the recording again, then finish this class's task."
                  : "The recording will appear here once your teacher shares it."}
            </p>
            <div className="flex flex-wrap gap-3">
              {upcoming && <JoinButton href={s.joinHref} startsAt={s.startsAt} live={s.phase === "live"} track={track} />}
              {upcoming && (
                <Button asChild variant="secondary" size="lg">
                  <a href={data.icsHref}>
                    <CalendarPlusIcon aria-hidden="true" /> Add to calendar
                  </a>
                </Button>
              )}
              {!upcoming && s.recording && (
                <Button asChild size="lg">
                  <Link href={`${basePath}?tab=recording`}>Watch the recording</Link>
                </Button>
              )}
            </div>
          </Card>
          <Card>
            <h2 className="text-sm font-semibold text-muted-foreground">In this class</h2>
            <ul className="flex flex-col gap-2 text-base">
              <li className="flex items-center justify-between gap-2">
                Task
                {s.tasks[0] ? <StatusChip status={s.tasks[0].chip} /> : <span className="text-muted-foreground">None yet</span>}
              </li>
              <li className="flex items-center justify-between">
                Resources <span className="font-semibold">{data.resources.length}</span>
              </li>
              <li className="flex items-center justify-between">
                Recording <span className="font-semibold">{s.recording ? (s.recording.watched ? "Watched" : "Ready") : upcoming ? "After class" : "Coming later"}</span>
              </li>
            </ul>
          </Card>
        </div>
      )}

      {tab === "task" &&
        (s.tasks.length ? (
          <div className="flex flex-col gap-4">
            {taskPanel}
            {s.tasks.length > 1 && (
              <Card className="gap-2">
                <h2 className="text-sm font-semibold text-muted-foreground">More tasks for this class</h2>
                {s.tasks.slice(1).map((t) => (
                  <Link key={t.id} href={`/classes/tasks/${encodeURIComponent(t.id)}`} className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-border px-3 hover:border-primary">
                    <span className="font-semibold">{t.title}</span>
                    <StatusChip status={t.chip} />
                  </Link>
                ))}
              </Card>
            )}
          </div>
        ) : (
          <Card>
            <EmptyState illustration="tasks" title="There is no task for this class yet. Your teacher will add it here." />
          </Card>
        ))}

      {tab === "resources" &&
        (data.resources.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {data.resources.map((r) =>
              r.kind === "FILE" || r.fileHref ? (
                <li key={r.id}>
                  <FileTile id={r.id} title={r.title} filename={r.fileName} contentType={r.contentType} sizeBytes={r.sizeBytes} />
                </li>
              ) : (
                <li key={r.id}>
                  <a href={r.href} target="_blank" rel="noopener noreferrer" className="flex min-h-14 items-center rounded-lg border border-border bg-card px-4 font-semibold text-primary shadow-card hover:underline">
                    {r.title}
                  </a>
                </li>
              ),
            )}
          </ul>
        ) : (
          <Card>
            <EmptyState illustration="path" title="No resources have been shared for this class yet." />
          </Card>
        ))}

      {tab === "recording" &&
        (s.recording ? (
          <Card>
            <RecordingPlayer recording={s.recording} title={s.title} track={track} />
          </Card>
        ) : (
          <Card>
            <EmptyState illustration="calendar" title={upcoming ? "The recording will be here after the class." : "The recording is not ready yet. It will appear here once your teacher shares it."} />
          </Card>
        ))}

      {tab === "discussion" && discussion}
      {tab === "discussion" && !discussion && (
        <Card>
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-brand-soft text-accent-foreground" aria-hidden="true">
              <MessagesSquareIcon className="size-6" />
            </span>
            <h2 className="text-xl font-semibold">A place to talk about this class</h2>
            <p className="max-w-md text-base text-muted-foreground">Class conversations happen in The Majlis.</p>
            <Button asChild variant="secondary">
              <Link href="/majlis">Open The Majlis</Link>
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
