import Link from "next/link";
import {
  ArrowLeftIcon,
  CalendarPlusIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  CircleIcon,
  Clock3Icon,
  ExternalLinkIcon,
  LinkIcon,
  MessagesSquareIcon,
  NotebookPenIcon,
  NotebookTextIcon,
  PlayCircleIcon,
  UserRoundIcon,
  VideoIcon,
} from "lucide-react";
import type { ClassSummary, RecordingPageData, SessionPageData, TaskLink } from "@/lib/classwork/live-classes";
import type { StudentResource } from "@/lib/lms/content";
import { TASK_TYPE_LABEL } from "@/lib/classwork/status";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LiveBadge } from "@/components/app/session-card";
import { StatusChip } from "@/components/app/status-chip";
import { FileTile } from "@/components/files/file-tile";
import { JOIN_OPENS_MINUTES_BEFORE } from "@/lib/lms/join-window";
import { JoinButton, RecordingPlayer } from "./live-parts";

/* The class (session) page, laid out like a course lesson: the class's main
 * moment first (the live session to join, or the recording to watch), then
 * one clear list of everything in the class (the live session, recording,
 * slides and resources, the task with the student's hand-in state), and a
 * short progress panel. Each row is one thing with an icon, a state and one
 * action. The task row opens the existing task page, where work is uploaded.
 *
 * `tab` is kept for old links: ?tab=task shows the first task inline, and
 * ?tab=discussion the class's Majlis group (only when `community` is on, i.e.
 * the Majlis is open to this viewer; see lib/app/launch-flags). */

export type SessionTab = "overview" | "task" | "resources" | "recording" | "discussion";
export const SESSION_TABS: { id: SessionTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "task", label: "Task" },
  { id: "resources", label: "Resources" },
  { id: "recording", label: "Recording" },
  { id: "discussion", label: "Discussion" },
];

const taskHref = (id: string) => `/classes/tasks/${encodeURIComponent(id)}`;

export function SessionView({
  data,
  tab,
  taskPanel,
  discussion = null,
  basePath,
  track = true,
  community = true,
  notes = null,
  notesState = null,
}: {
  data: SessionPageData;
  tab: SessionTab;
  taskPanel: React.ReactNode;
  discussion?: React.ReactNode;
  basePath: string;
  track?: boolean;
  /** The class discussion (The Majlis) is open to this viewer. */
  community?: boolean;
  /** "Your notes" (components/classwork/class-notes), the student's own notes for this class. */
  notes?: React.ReactNode;
  /** For the class content row: has the student saved notes for this class? */
  notesState?: { saved: boolean } | null;
}) {
  const s = data.summary;
  const upcoming = s.phase === "upcoming" || s.phase === "live";
  const itemCount = 2 + data.resources.length + s.tasks.length + (notes ? 1 : 0);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <Link href="/classes" className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-sm text-sm font-semibold text-primary hover:underline">
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> All classes
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">Week {s.week}</Badge>
          {s.phase === "live" && <LiveBadge />}
          {s.phase === "upcoming" && <Badge tone="outline">Upcoming</Badge>}
          {s.phase === "past" && <Badge tone="outline">Took place</Badge>}
        </div>
        <h1 className="max-w-4xl text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">{s.title}</h1>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-lg text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Clock3Icon className="size-4" aria-hidden="true" />
            <time dateTime={s.startsAt}>{s.when}</time> · {s.durationMin} min
          </span>
          <span className="inline-flex items-center gap-1.5">
            <UserRoundIcon className="size-4" aria-hidden="true" /> {s.teacher}
          </span>
        </p>
      </header>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="flex min-w-0 flex-col gap-8">
          {tab === "task" && taskPanel}

          {upcoming ? (
            <LivePanel summary={s} icsHref={data.icsHref} track={track} />
          ) : s.recording ? (
            <section id="recording" aria-label="Class recording" className="scroll-mt-24">
              <RecordingPlayer key={s.recording.key} recording={s.recording} title={s.title} track={track} />
            </section>
          ) : (
            <Card className="flex-row items-center gap-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <PlayCircleIcon className="size-5" aria-hidden="true" />
              </span>
              <p className="text-base text-muted-foreground">The recording is not ready yet. It will appear here as soon as your teacher shares it, usually within a day of the class.</p>
            </Card>
          )}

          <section aria-labelledby="class-content-title" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="class-content-title" className="scroll-mt-24 text-2xl font-semibold">
                Class content
              </h2>
              <span className="text-sm text-muted-foreground">{itemCount} items</span>
            </div>
            <ol className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card shadow-card">
              <LiveRow summary={s} />
              <RecordingRow summary={s} />
              {data.resources.map((r) => (
                <ResourceRow key={r.id} resource={r} />
              ))}
              {s.tasks.length ? (
                s.tasks.map((t) => <TaskRow key={t.id} task={t} />)
              ) : (
                <Row icon={<NotebookPenIcon className="size-5" />} title="Class task" meta="Your teacher will add this class's task here." muted />
              )}
              {notes && (
                <Row
                  icon={<NotebookTextIcon className="size-5" />}
                  title="Your notes"
                  meta={notesState?.saved ? "Saved. Only you and your teachers can see them" : "Write or upload your own notes for this class"}
                  href="#your-notes"
                  state={notesState?.saved ? <Badge tone="success"><CheckCircle2Icon aria-hidden="true" /> Saved</Badge> : <span className="text-sm font-semibold text-primary">Add notes</span>}
                />
              )}
              {community && (
                <Row icon={<MessagesSquareIcon className="size-5" />} title="Class discussion" meta="Talk about this class with your cohort in The Majlis" href={`${basePath}${basePath.includes("?") ? "&" : "?"}tab=discussion#discussion`} state={<ChevronRightIcon className="size-5 text-muted-foreground" aria-hidden="true" />} />
              )}
            </ol>
          </section>

          {notes}

          {tab === "discussion" && community && discussion && (
            <section id="discussion" aria-label="Class discussion" className="scroll-mt-24">
              {discussion}
            </section>
          )}
        </div>

        <ProgressPanel summary={s} resources={data.resources.length} />
      </div>
    </div>
  );
}

/** A recording that is not tied to one class (e.g. a welcome talk): its own
 * page, laid out like a class page. The player, then its resources and tasks. */
export function RecordingView({ data, track = true, notes = null }: { data: RecordingPageData; track?: boolean; notes?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <Link href="/classes?view=recordings" className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-sm text-sm font-semibold text-primary hover:underline">
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Past Classes
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">Recording</Badge>
          {data.recording.watched && (
            <Badge tone="success">
              <CheckCircle2Icon aria-hidden="true" /> Watched
            </Badge>
          )}
        </div>
        <h1 className="max-w-4xl text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">{data.title}</h1>
        <p className="text-lg text-muted-foreground">
          Added <time dateTime={data.addedAt}>{data.added}</time>
          {data.description ? ` · ${data.description}` : ""}
        </p>
      </header>

      <div className="flex min-w-0 max-w-4xl flex-col gap-8">
        <section id="recording" aria-label="Recording" className="scroll-mt-24">
          <RecordingPlayer key={data.recording.key} recording={data.recording} title={data.title} track={track} />
        </section>

        <section aria-labelledby="recording-content-title" className="flex flex-col gap-3">
          <h2 id="recording-content-title" className="text-2xl font-semibold">
            With this recording
          </h2>
          {data.resources.length || data.tasks.length ? (
            <ol className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card shadow-card">
              {data.resources.map((r) => (
                <ResourceRow key={r.id} resource={r} />
              ))}
              {data.tasks.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ol>
          ) : (
            <p className="rounded-lg bg-muted px-4 py-3 text-base text-muted-foreground">No resources or tasks have been shared with this recording.</p>
          )}
        </section>

        {notes}
      </div>
    </div>
  );
}

function ResourceRow({ resource: r }: { resource: StudentResource }) {
  if (r.kind === "FILE" || r.fileHref)
    return (
      <li>
        <FileTile variant="row" id={r.id} title={r.title} filename={r.fileName} contentType={r.contentType} sizeBytes={r.sizeBytes} />
      </li>
    );
  // Row renders its own list item.
  return <Row icon={<LinkIcon className="size-5" />} title={r.title} meta="Link" href={r.href} external state={<span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">Open <ExternalLinkIcon className="size-3.5" aria-hidden="true" /></span>} />;
}

/** The live session, before and during the class: join and add to calendar. */
function LivePanel({ summary: s, icsHref, track }: { summary: ClassSummary; icsHref: string; track: boolean }) {
  return (
    <section aria-label="Live session" className={cn("relative isolate flex flex-col gap-5 overflow-hidden rounded-[20px] bg-hero p-6 text-hero-foreground ring-1 ring-hero-rule sm:p-8", s.phase === "live" && "ring-live/60")}>
      <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-[3px]", s.phase === "live" ? "bg-live" : "bg-gold-line")} />
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-semibold text-hero-muted">{s.phase === "live" ? "Happening now on Zoom" : "Live session on Zoom"}</p>
        <p className="font-display text-2xl leading-snug font-semibold text-balance">
          <time dateTime={s.startsAt}>{s.when}</time>
        </p>
        {s.phase !== "live" && <p className="text-base text-hero-muted">The join button opens {JOIN_OPENS_MINUTES_BEFORE} minutes before the start. You go straight in, muted.</p>}
      </div>
      <div className="flex flex-wrap gap-3">
        <JoinButton href={s.joinHref} startsAt={s.startsAt} live={s.phase === "live"} track={track} />
        {s.phase !== "live" && (
          <Button asChild variant="secondary" size="lg">
            <a href={icsHref}>
              <CalendarPlusIcon aria-hidden="true" /> Add to calendar
            </a>
          </Button>
        )}
      </div>
    </section>
  );
}

function ProgressPanel({ summary: s, resources }: { summary: ClassSummary; resources: number }) {
  const task = s.tasks[0];
  const handedIn = task ? task.chip === "submitted" || task.chip === "reviewed" : false;
  const steps = [
    { label: "Join the live session", done: s.phase === "past", detail: s.phase === "past" ? "Took place" : s.phase === "live" ? "Happening now" : "Upcoming" },
    { label: "Watch the recording", done: Boolean(s.recording?.watched), detail: s.recording ? (s.recording.watched ? "Watched" : "Ready to watch") : "After the class" },
    { label: "Hand in the task", done: handedIn, detail: task ? null : "No task yet" },
  ];
  return (
    <aside aria-labelledby="progress-title" className="lg:sticky lg:top-8">
      <Card className="gap-5">
        <h2 id="progress-title" className="text-lg font-semibold">
          Your progress
        </h2>
        <ul className="flex flex-col gap-4">
          {steps.map((step) => (
            <li key={step.label} className="flex items-start gap-3">
              {step.done ? (
                <CheckCircle2Icon className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <CircleIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-base font-semibold">
                  {step.label}
                  <span className="sr-only">{step.done ? " (done)" : " (not done yet)"}</span>
                </span>
                {step.label === "Hand in the task" && task ? <StatusChip status={task.chip} /> : <span className="text-sm text-muted-foreground">{step.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
        <p className="border-t border-border pt-4 text-sm text-muted-foreground">
          {resources ? `${resources} ${resources === 1 ? "resource" : "resources"} shared for this class.` : "No resources shared for this class yet."}
        </p>
      </Card>
    </aside>
  );
}

function LiveRow({ summary: s }: { summary: ClassSummary }) {
  const state =
    s.phase === "live" ? <LiveBadge /> : s.phase === "past" ? <Badge tone="success"><CheckCircle2Icon aria-hidden="true" /> Took place</Badge> : <Badge tone="outline">Upcoming</Badge>;
  return <Row icon={<VideoIcon className="size-5" />} title="Live session" meta={`${s.when} · ${s.durationMin} min`} state={state} />;
}

function RecordingRow({ summary: s }: { summary: ClassSummary }) {
  if (!s.recording)
    return <Row icon={<PlayCircleIcon className="size-5" />} title="Class recording" meta={s.phase === "past" ? "Not shared yet. It will appear here soon." : "Available after the class"} muted />;
  return (
    <Row
      icon={<PlayCircleIcon className="size-5" />}
      title="Class recording"
      meta={`${s.durationMin} min`}
      href="#recording"
      state={s.recording.watched ? <Badge tone="success"><CheckCircle2Icon aria-hidden="true" /> Watched</Badge> : <span className="text-sm font-semibold text-primary">Watch</span>}
    />
  );
}

function TaskRow({ task }: { task: TaskLink }) {
  const action = task.chip === "not_started" ? "Start" : task.chip === "needs_another_try" ? "Try again" : "View";
  return (
    <Row
      icon={<NotebookPenIcon className="size-5" />}
      title={task.title}
      meta={`Task${task.type ? ` · ${TASK_TYPE_LABEL[task.type]}` : ""} · hand in your work here`}
      href={taskHref(task.id)}
      state={
        <span className="flex items-center gap-3">
          <StatusChip status={task.chip} />
          <span className="hidden text-sm font-semibold text-primary sm:inline">{action}</span>
        </span>
      }
    />
  );
}

/** One line in the class content list. The whole row is the link when it has one. */
function Row({ icon, title, meta, state, href, external, muted }: { icon: React.ReactNode; title: string; meta: string; state?: React.ReactNode; href?: string; external?: boolean; muted?: boolean }) {
  const body = (
    <>
      <span aria-hidden="true" className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", muted ? "bg-muted text-muted-foreground" : "bg-brand-soft text-accent-foreground")}>
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-base leading-snug font-semibold text-pretty">{title}</span>
        <span className="text-sm text-muted-foreground">{meta}</span>
      </span>
      {state && <span className="shrink-0 max-sm:w-full max-sm:pl-14">{state}</span>}
    </>
  );
  const cls = "flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-5";
  if (!href) return <li className={cls}>{body}</li>;
  return (
    <li>
      {external || href.startsWith("#") ? (
        <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={cn(cls, "group transition-colors duration-150 hover:bg-muted")}>
          {body}
        </a>
      ) : (
        <Link href={href} className={cn(cls, "group transition-colors duration-150 hover:bg-muted")}>
          {body}
        </Link>
      )}
    </li>
  );
}
