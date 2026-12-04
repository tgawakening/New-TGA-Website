import Link from "next/link";
import type { ReactNode } from "react";
import { lessonStatus, toLessonView } from "@/lib/sirah/classroom";
import type { getClassroomData } from "@/services/sirah-classroom.service";
import type { StudentResource } from "@/lib/lms/content";
import type { StudentSessionView } from "@/lib/lms/schedule";
import type { TaskLink } from "@/components/sirah/tasks/task-links";
import type { ClassroomClock } from "./clock";
import { STATUS_TEXT } from "./clock";
import s from "./classroom.module.css";

type Lesson = Awaited<ReturnType<typeof getClassroomData>>["lessons"][number];
type ExternalRecording = { id: string; sessionId: string; title: string; url: string; internal?: boolean };
type Task = TaskLink & { sessionId: string | null; recordingId: string | null; externalRecordingId: string | null };
type Item = { key: string; icon: "recording" | "file" | "slides" | "task" | "link"; title: string; href: string; action: string; external?: boolean; submitted?: boolean; description?: string; /** Resource id: opens the in-app viewer (FilePreviewHost). */ preview?: string };

function Icon({ kind }: { kind: Item["icon"] }) {
  const path = kind === "recording" ? <path d="m9 6 10 6-10 6z" />
    : kind === "task" ? <path d="m5 12 4 4L19 6" />
    : kind === "slides" ? <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m5 16 4-4 3 3 3-5 4 6" /></>
    : kind === "link" ? <><path d="M10 13a4 4 0 0 0 6 .4l2-2a4 4 0 0 0-5.7-5.7l-1.1 1.1" /><path d="M14 11a4 4 0 0 0-6-.4l-2 2a4 4 0 0 0 5.7 5.7l1.1-1.1" /></>
    : <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h4M9 12h6M9 16h6" /></>;
  return <span className={`${s.curriculumIcon} ${kind === "task" ? s.curriculumIconTask : ""}`} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{path}</svg></span>;
}

function Rows({ items }: { items: Item[] }) {
  if (!items.length) return null;
  return <ul className={s.curriculumItems}>{items.map((item) => <li key={item.key}>
    <a className={s.curriculumItem} href={item.href} data-file-preview={item.preview} data-file-title={item.preview ? item.title : undefined} {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
      <Icon kind={item.icon} />
      <span className={s.curriculumItemTitle}>{item.title}{item.description && <small>{item.description}</small>}</span>
      <span className={s.curriculumAction}>{item.submitted !== undefined && <span className={`${s.curriculumTaskStatus} ${item.submitted ? s.curriculumSubmitted : ""}`}>{item.submitted ? "Submitted" : "Not submitted"}</span>}<span>{item.action}</span></span>
    </a>
  </li>)}</ul>;
}

function ClassCard({ date, detail, title, status, tone, current, children }: { date: ReactNode; detail: string; title: ReactNode; status: string; tone: "next" | "done" | "neutral"; current?: boolean; children?: ReactNode }) {
  return <li className={`${s.curriculumCard} ${current ? s.curriculumCurrent : ""}`}>
    <div className={s.curriculumHeader}>
      <div className={s.curriculumDate}>{date}{detail && <small>{detail}</small>}</div>
      <h3 className={s.curriculumTitle}>{title}</h3>
      <span className={`${s.curriculumStatus} ${tone === "next" ? s.stNext : tone === "done" ? s.stDone : s.stLock}`}>{status}</span>
    </div>
    {children}
  </li>;
}

const taskItem = (task: Task): Item => ({ key: `task:${task.id}`, icon: "task", title: task.title, href: `/seerah/classroom/tasks/${encodeURIComponent(task.id)}`, action: "Open task", submitted: task.submitted });
const resourceItem = (resource: StudentResource): Item => ({
  key: `resource:${resource.id}`,
  icon: resource.kind === "LINK" ? "link" : /presentation|powerpoint/i.test(resource.contentType ?? "") ? "slides" : "file",
  title: resource.title, href: resource.href, action: resource.kind === "LINK" ? "Open link" : "View file", external: true,
  preview: resource.kind === "FILE" ? resource.id : undefined,
  description: `${resource.kind === "LINK" ? "Link" : "File"}${resource.sizeBytes === null ? "" : resource.sizeBytes >= 1024 ** 3 ? ` · ${(resource.sizeBytes / 1024 ** 3).toFixed(1)} GB` : resource.sizeBytes >= 1024 ** 2 ? ` · ${(resource.sizeBytes / 1024 ** 2).toFixed(1)} MB` : ` · ${Math.max(1, Math.round(resource.sizeBytes / 1024))} KB`}`,
});

export function Chronicle({ base, tab, sessions, lessons, completedIds, nextSessionId, nextLessonId, now, clock, recordings, externalRecordings, standaloneRecordings, tasks, resources }: {
  base: string; tab?: string; sessions: StudentSessionView[]; lessons: Lesson[]; completedIds: Set<string>; nextSessionId?: string; nextLessonId?: string; now: Date; clock: ClassroomClock;
  recordings: { sessionId: string; href: string }[]; externalRecordings: ExternalRecording[];
  standaloneRecordings: { id: string; title: string; description: string | null }[]; tasks: Task[]; resources: StudentResource[];
}) {
  // These are separate source types with no shared identifier: don't guess that
  // a legacy lesson and an LMS session are the same class based on their title.
  const selected = tab === "past" || tab === "tasks" ? tab : "live";
  const dated = [
    ...sessions.map((session) => ({ kind: "session" as const, date: session.startsAt, session })),
    ...lessons.map((lesson) => ({ kind: "lesson" as const, date: lesson.scheduledAt, lesson })),
  ].filter((entry) => {
    const past = entry.kind === "session"
      ? entry.session.phase === "past" || (entry.session.phase === "cancelled" && entry.session.endsAt <= now)
      : lessonStatus(entry.lesson.scheduledAt, now) === "past";
    return selected === "past" ? past : !past;
  }).sort((a, b) => (selected === "past" ? -1 : 1) * (a.date.getTime() - b.date.getTime()));
  return <>
    <nav className={s.chronicleTabs} aria-label="Chronicle views">
      {([["live", "Live & upcoming"], ["past", "Past & recordings"], ["tasks", "Tasks"]] as const).map(([value, label]) =>
        <Link key={value} href={`${base}?tab=${value}#chronicle`} aria-current={selected === value ? "page" : undefined}>{label}</Link>)}
    </nav>
    {selected === "tasks" ? (tasks.length ? <Rows items={tasks.map(taskItem)} /> : <p className={s.emptyLine}>There are no tasks available yet.</p>) : !dated.length && !(selected === "past" && standaloneRecordings.length) ? <p className={s.emptyLine}>{selected === "live" ? "No live or upcoming sessions are scheduled." : "Past sessions and recordings will appear here."}</p> : <ol className={s.curriculum}>
    {dated.map((entry) => {
      if (entry.kind === "session") {
        const session = entry.session;
        const watch = session.phase === "past" ? recordings.find((r) => r.sessionId === session.id) : undefined;
        const external = session.phase === "past" ? externalRecordings.filter((r) => r.sessionId === session.id) : [];
        const isNext = session.id === nextSessionId;
        const status = session.phase === "live" ? "Live now" : session.phase === "cancelled" ? "Cancelled" : isNext && session.phase === "upcoming" ? "Up next" : session.phase === "past" && (watch || external.length) ? "Recording available" : session.phase === "past" ? "Took place" : "Upcoming";
        const items: Item[] = [
          ...(watch ? [{ key: `watch:${session.id}`, icon: "recording" as const, title: "Class recording", href: watch.href, action: "View recording" }] : []),
          ...external.map((r): Item => ({ key: `recording:${r.id}`, icon: "recording", title: r.title, href: r.url, action: "View recording", external: !r.internal })),
          ...resources.filter((r) => r.sessionId === session.id && !external.some((recording) => recording.id === r.id)).flatMap((r) => [resourceItem(r), ...(r.kind === "LINK" && r.fileHref ? [{ key: `resource-file:${r.id}`, icon: "file" as const, title: r.fileName || `${r.title} file`, href: r.fileHref, action: "View file", external: true, preview: r.id }] : [])]),
          ...tasks.filter((task) => task.sessionId === session.id).map(taskItem),
          ...(session.joinable && !watch ? [{ key: `join:${session.id}`, icon: "link" as const, title: "Live class", href: session.joinPath, action: "Join class", external: true }] : []),
        ];
        return <ClassCard key={`session:${session.id}`} date={<time dateTime={session.startsAt.toISOString()}>{clock.shortDate.format(session.startsAt)}</time>} detail={`${session.durationMin} min${session.phase === "past" && !watch && !external.length ? " · recording coming later" : ""}`} title={session.title} status={status} tone={session.phase === "live" || isNext ? "next" : session.phase === "past" ? "done" : "neutral"} current={isNext}><Rows items={items} /></ClassCard>;
      }
      const lesson = entry.lesson;
      const status = lessonStatus(lesson.scheduledAt, now);
      const done = completedIds.has(lesson.id);
      const isNext = lesson.id === nextLessonId;
      const view = toLessonView(lesson, lesson.materials, { enrolled: true }, now);
      const items: Item[] = view.materials.filter((m) => m.url).map((m) => ({ key: `material:${m.id}`, icon: m.kind === "RECORDING" ? "recording" : m.kind === "SLIDES" ? "slides" : m.kind === "LINK" ? "link" : "file", title: m.title, href: m.url!, action: m.kind === "RECORDING" ? "View recording" : m.kind === "LINK" ? "Open link" : "View material", external: true }));
      return <ClassCard key={`lesson:${lesson.id}`} date={<time dateTime={lesson.scheduledAt.toISOString()}>{clock.shortDate.format(lesson.scheduledAt)}</time>} detail={`Week ${lesson.weekNumber}`} title={<Link href={`${base}/${lesson.id}`}>{lesson.title}</Link>} status={done ? "Completed" : status === "live" ? "Live now" : isNext ? "Up next" : STATUS_TEXT[status]} tone={done ? "done" : status === "live" || isNext ? "next" : "neutral"} current={isNext}>{!done && status === "past" && <p className={s.curriculumNote}>Not marked complete</p>}<Rows items={items} /></ClassCard>;
    })}
    {selected === "past" && standaloneRecordings.map((recording) => <ClassCard key={`standalone:${recording.id}`} date="Recording" detail="" title={recording.title} status="Recording available" tone="done"><Rows items={[{ key: `recording:${recording.id}`, icon: "recording", title: recording.title, href: `/classes/recordings/${encodeURIComponent(recording.id)}`, action: "Watch", description: recording.description ?? undefined }, ...resources.filter((r) => r.parentRecordingId === recording.id).flatMap((r) => [resourceItem(r), ...(r.fileHref && r.kind === "LINK" ? [{ key: `resource-file:${r.id}`, icon: "file" as const, title: r.fileName || `${r.title} file`, href: r.fileHref, action: "View file", external: true, preview: r.id }] : [])]), ...tasks.filter((task) => task.externalRecordingId === recording.id).map(taskItem)]} /></ClassCard>)}
  </ol>}</>;
}
