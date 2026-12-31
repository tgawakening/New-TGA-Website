import "server-only";
import { prisma } from "@/lib/prisma";
import { lmsSessionsAvailable, studentSchedule, type StudentSessionView } from "@/lib/lms/schedule";
import { recordingsAvailable, studentRecordings, playPath } from "@/lib/lms/recordings";
import { studentExternalRecordings, studentStandaloneRecordings } from "@/lib/lms/external-recordings";
import { bunnyEmbedPath, bunnyThumbnailUrl } from "@/lib/lms/bunny";
import { lmsContentAvailable, studentContent, type StudentResource } from "@/lib/lms/content";
import { studentTaskList } from "@/lib/lms/tasks";
import type { ClassroomClock } from "@/components/indigo/classroom/clock";
import { studentChip, studentMaySubmit, parseTaskType, type TaskType } from "./status";
import type { TaskStatus } from "@/lib/today/types";
import type { AccessPaused } from "@/lib/sirah/access-paused";
import { studentAccessPaused } from "@/lib/sirah/access-paused.server";

/* Live Classes for a student (Part A). Everything starts from the existing
 * paid + active rule (studentSchedule): not allowed -> nothing is read. */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type RecordingInfo =
  | { kind: "video"; key: string; src: string; watched: boolean; position: number }
  | { kind: "bunny"; key: string; embed: string; thumbnail: string | null; watched: boolean }
  | { kind: "link"; key: string; href: string; watched: boolean };

export type TaskLink = { id: string; title: string; type: TaskType | null; dueAt: string | null; chip: TaskStatus; /** Work may be handed in (or in again) now. */ maySubmit?: boolean };

export type ClassSummary = {
  id: string;
  title: string;
  startsAt: string;
  when: string;
  time: string;
  durationMin: number;
  phase: StudentSessionView["phase"];
  joinable: boolean;
  joinHref: string;
  teacher: string;
  week: number;
  recording: RecordingInfo | null;
  tasks: TaskLink[];
  resourceCount: number;
};

export type LiveClassesData = {
  allowed: boolean;
  /** When not allowed: why the classroom is closed (display only); null when unknown. */
  paused?: AccessPaused | null;
  zone: string;
  live: ClassSummary[];
  next: ClassSummary | null;
  upcoming: ClassSummary[];
  past: { week: number; label: string; classes: ClassSummary[] }[];
  /** Recordings not tied to one class (each has its own page under /classes/recordings). */
  extras: RecordingExtra[];
};

export type RecordingExtra = { id: string; title: string; added: string; addedAt: string; recording: RecordingInfo; tasks: TaskLink[] };

async function teacherNames(emails: string[]) {
  const unique = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  const users = unique.length ? await prisma.user.findMany({ where: { email: { in: unique } }, select: { email: true, fullName: true } }) : [];
  const map = new Map(users.map((u) => [u.email.trim().toLowerCase(), u.fullName]));
  return (email: string) => map.get(email.trim().toLowerCase()) ?? "Your teacher";
}

async function watches(userId: string) {
  const rows = await prisma.recordingWatch.findMany({ where: { studentUserId: userId }, select: { recordingKey: true, watchedAt: true, lastPositionSec: true } });
  return new Map(rows.map((r) => [r.recordingKey, r]));
}

type Context = Awaited<ReturnType<typeof loadContext>>;

async function loadContext(userId: string, now: Date) {
  if (!(await lmsSessionsAvailable())) return null;
  const schedule = await studentSchedule(userId, now);
  if (!schedule.allowed) return null;
  const contentReady = await lmsContentAvailable();
  const [recordings, external, standalone, tasks, content, watched] = await Promise.all([
    recordingsAvailable().then((ok) => (ok ? studentRecordings(userId, now) : [])),
    contentReady ? studentExternalRecordings(userId, now) : Promise.resolve([]),
    contentReady ? studentStandaloneRecordings(userId, now) : Promise.resolve([]),
    studentTaskList(userId, now),
    contentReady ? studentContent(userId, now) : Promise.resolve({ allowed: false as const, resources: [] as StudentResource[], announcements: [] }),
    watches(userId),
  ]);
  const all = [...schedule.upcoming, ...schedule.past];
  const teacher = await teacherNames(all.map((s) => s.host.email));
  const first = all.reduce((min, s) => Math.min(min, s.startsAt.getTime()), Number.POSITIVE_INFINITY);
  return { schedule, recordings, external, standalone, tasks, resources: content.resources, watched, teacher, first };
}

function taskLinks(ctx: Context & object, match: (task: Context extends null ? never : NonNullable<Context>["tasks"][number]) => boolean): TaskLink[] {
  return ctx.tasks.filter(match).map((task) => ({ id: task.id, title: task.title, type: parseTaskType(task.type), dueAt: task.dueAt?.toISOString() ?? null, chip: studentChip(task.submissions[0] ?? null), maySubmit: studentMaySubmit(task.submissions[0] ?? null) }));
}

function recordingFor(ctx: NonNullable<Context>, sessionId: string): RecordingInfo | null {
  const zoom = ctx.recordings.find((r) => r.sessionId === sessionId);
  if (zoom) {
    const key = `zoom:${zoom.recordingId}`;
    const w = ctx.watched.get(key);
    return { kind: "video", key, src: playPath(zoom.recordingId), watched: Boolean(w?.watchedAt), position: w?.lastPositionSec ?? 0 };
  }
  const link = ctx.external.find((r) => r.sessionId === sessionId && (r.bunnyVideoId || r.url));
  if (!link) return null;
  const key = `external:${link.id}`;
  const watched = Boolean(ctx.watched.get(key)?.watchedAt);
  return link.bunnyVideoId
    ? { kind: "bunny", key, embed: bunnyEmbedPath(link.id), thumbnail: bunnyThumbnailUrl(link.bunnyVideoId), watched }
    : { kind: "link", key, href: link.url!, watched };
}

function summary(ctx: NonNullable<Context>, session: StudentSessionView, clock: ClassroomClock): ClassSummary {
  const zoom = ctx.recordings.find((r) => r.sessionId === session.id);
  const ext = ctx.external.filter((r) => r.sessionId === session.id).map((r) => r.id);
  return {
    id: session.id,
    title: session.title,
    startsAt: session.startsAt.toISOString(),
    when: clock.longDate.format(session.startsAt),
    time: clock.time.format(session.startsAt),
    durationMin: session.durationMin,
    phase: session.phase,
    joinable: session.joinable,
    joinHref: session.joinPath,
    teacher: ctx.teacher(session.host.email),
    week: Number.isFinite(ctx.first) ? Math.floor((session.startsAt.getTime() - ctx.first) / WEEK_MS) + 1 : 1,
    recording: session.phase === "past" ? recordingFor(ctx, session.id) : null,
    tasks: taskLinks(ctx, (t) => t.sessionId === session.id || (zoom ? t.recordingId === zoom.recordingId : false) || (t.externalRecordingId ? ext.includes(t.externalRecordingId) : false)),
    resourceCount: ctx.resources.filter((r) => r.sessionId === session.id).length,
  };
}

export async function liveClasses(userId: string, clock: ClassroomClock, now = new Date()): Promise<LiveClassesData> {
  const empty: LiveClassesData = { allowed: false, zone: clock.zoneName, live: [], next: null, upcoming: [], past: [], extras: [] };
  const ctx = await loadContext(userId, now);
  if (!ctx) return (await lmsSessionsAvailable()) ? { ...empty, paused: await studentAccessPaused(userId, now) } : empty;
  const live = ctx.schedule.upcoming.filter((s) => s.phase === "live").map((s) => summary(ctx, s, clock));
  const coming = ctx.schedule.upcoming.filter((s) => s.phase === "upcoming").map((s) => summary(ctx, s, clock));
  const past = ctx.schedule.past.filter((s) => s.phase === "past").map((s) => summary(ctx, s, clock));
  const weeks = new Map<number, ClassSummary[]>();
  for (const item of past) weeks.set(item.week, [...(weeks.get(item.week) ?? []), item]);
  return {
    allowed: true,
    zone: clock.zoneName,
    live,
    next: coming[0] ?? null,
    upcoming: coming.slice(1),
    past: [...weeks.entries()].sort((a, b) => b[0] - a[0]).map(([week, classes]) => ({ week, label: `Week ${week}`, classes })),
    extras: ctx.standalone.flatMap((r) => {
      const extra = standaloneExtra(ctx, r, clock);
      return extra ? [extra] : [];
    }),
  };
}

function standaloneExtra(ctx: NonNullable<Context>, r: NonNullable<Context>["standalone"][number], clock: ClassroomClock): RecordingExtra | null {
  const key = `external:${r.id}`;
  const watched = Boolean(ctx.watched.get(key)?.watchedAt);
  const recording: RecordingInfo | null = r.bunnyVideoId ? { kind: "bunny", key, embed: bunnyEmbedPath(r.id), thumbnail: bunnyThumbnailUrl(r.bunnyVideoId), watched } : r.url ? { kind: "link", key, href: r.url, watched } : null;
  if (!recording) return null;
  return { id: r.id, title: r.title, added: clock.shortDate.format(r.createdAt), addedAt: r.createdAt.toISOString(), recording, tasks: taskLinks(ctx, (t) => t.externalRecordingId === r.id) };
}

/* ---------- A recording's own page (one not tied to a class) ---------- */

export type RecordingPageData = RecordingExtra & { description: string | null; resources: StudentResource[] };

/** Only a published recording this student's paid + active cohort can see
 * (studentStandaloneRecordings applies that rule); anything else is null. */
export async function recordingPage(userId: string, recordingId: string, clock: ClassroomClock, now = new Date()): Promise<RecordingPageData | null> {
  const ctx = await loadContext(userId, now);
  if (!ctx) return null;
  const row = ctx.standalone.find((r) => r.id === recordingId);
  if (!row) return null;
  const extra = standaloneExtra(ctx, row, clock);
  if (!extra) return null;
  return { ...extra, description: row.originalFilename ?? null, resources: ctx.resources.filter((r) => r.parentRecordingId === row.id) };
}

/* ---------- The Session (class) page ---------- */

export type SessionPageData = {
  summary: ClassSummary;
  /** The student's cohort: its Majlis group is this class's discussion. */
  cohortId: string | null;
  resources: StudentResource[];
  icsHref: string;
};

export async function sessionPage(userId: string, sessionId: string, clock: ClassroomClock, now = new Date()): Promise<SessionPageData | null> {
  const ctx = await loadContext(userId, now);
  if (!ctx) return null;
  // Only a session of the student's own cohort: the schedule lists nothing else.
  const session = [...ctx.schedule.upcoming, ...ctx.schedule.past].find((s) => s.id === sessionId);
  if (!session || session.phase === "cancelled") return null;
  const summaryRow = summary(ctx, session, clock);
  // The recording tab also shows a past class's recording when it is live-adjacent.
  if (!summaryRow.recording && session.phase === "past") summaryRow.recording = recordingFor(ctx, session.id);
  return {
    summary: summaryRow,
    cohortId: ctx.schedule.cohortId ?? null,
    resources: ctx.resources.filter((r) => r.sessionId === session.id),
    icsHref: `/api/classwork/sessions/${encodeURIComponent(session.id)}/ics`,
  };
}

/** For the watch-progress endpoint: may this student watch this recording key? */
export async function studentMayWatch(userId: string, key: string, now = new Date()) {
  const [kind, id] = key.split(":");
  if (!id || !/^[A-Za-z0-9_-]{1,191}$/.test(id)) return false;
  if (kind === "zoom") return (await recordingsAvailable()) && (await studentRecordings(userId, now)).some((r) => r.recordingId === id);
  if (kind === "external") {
    if (!(await lmsContentAvailable())) return false;
    const [external, standalone] = await Promise.all([studentExternalRecordings(userId, now), studentStandaloneRecordings(userId, now)]);
    return external.some((r) => r.id === id) || standalone.some((r) => r.id === id);
  }
  return false;
}
