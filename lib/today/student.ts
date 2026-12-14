import "server-only";
import { lmsSessionsAvailable, studentSchedule } from "@/lib/lms/schedule";
import { lmsContentAvailable } from "@/lib/lms/content";
import { recordingsAvailable, studentRecordings, watchPath } from "@/lib/lms/recordings";
import { studentExternalRecordings } from "@/lib/lms/external-recordings";
import { studentTaskList } from "@/lib/lms/tasks";
import { unreadCount, SCHEDULE_LINK, CLASSROOM_LINK } from "@/lib/lms/notifications";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG, SIRAH_TITLE } from "@/lib/sirah/catalog";
import { partnerByCode } from "@/lib/sirah/partners";
import { studentCurrentCycles } from "@/lib/sirah/student-cycles";
import { studentFee } from "./fees";
import { studentAccessPaused } from "@/lib/sirah/access-paused.server";
import type { ClassroomClock } from "@/components/indigo/classroom/clock";
import { toClassItem } from "./time";
import { studentChip } from "@/lib/classwork/status";
import type { StudentToday, TaskItem } from "./types";

const taskHref = (id: string) => `/classes/tasks/${encodeURIComponent(id)}`;

/** The student's Today, from the same paid + active rule the classroom uses.
 * Not allowed -> `enrolled: false` and nothing else is read. */
export async function loadStudentToday(userId: string, firstName: string, clock: ClassroomClock, now = new Date()): Promise<StudentToday> {
  // The monthly fee is shown whether or not the classroom is open: a student
  // paused for an unpaid month needs it most. A read failure hides the tile.
  const fee = studentFee(await studentCurrentCycles(userId, now).catch(() => []));
  const empty: StudentToday = {
    firstName,
    zone: clock.zoneName,
    enrolled: false,
    partner: null,
    fee,
    nextClass: null,
    todayTask: null,
    continueItem: null,
    course: { title: SIRAH_TITLE, href: CLASSROOM_LINK, classesDone: 0, classesTotal: 0, nextUp: null, newActivity: 0 },
    tasks: { submitted: 0, total: 0 },
  };
  if (!(await lmsSessionsAvailable())) return empty;
  const schedule = await studentSchedule(userId, now);
  // Closed: say why. Display only: the access check above already decided.
  if (!schedule.allowed) return { ...empty, access: await studentAccessPaused(userId, now) };

  const contentAvailable = await lmsContentAvailable();
  const [tasks, recordings, external, unread, order] = await Promise.all([
    studentTaskList(userId, now),
    recordingsAvailable().then((ok) => (ok ? studentRecordings(userId, now) : [])),
    contentAvailable ? studentExternalRecordings(userId, now) : Promise.resolve([]),
    contentAvailable ? unreadCount(userId) : Promise.resolve(0),
    // The same order the classroom access check reads (lib/lms/access.ts).
    // partnerCode is display only here: it never affects access.
    prisma.sirahOrder.findFirst({ where: { userId, course: { slug: SIRAH_SLUG }, archivedAt: null }, orderBy: { createdAt: "desc" }, select: { partnerCode: true } }),
  ]);

  const next = schedule.next;
  const nextClass = next ? toClassItem(next, clock, next.joinable ? next.joinPath : SCHEDULE_LINK, next.joinable) : null;

  const items: TaskItem[] = tasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: studentChip(task.submissions[0] ?? null),
    href: taskHref(task.id),
  }));
  const submitted = items.filter((task) => task.status !== "not_started").length;
  // Today's task: work sent back for another try first, then the oldest not
  // yet started; once all are in, the latest.
  const todayTask = items.find((task) => task.status === "needs_another_try") ?? items.find((task) => task.status === "not_started") ?? items.at(-1) ?? null;

  // Continue where you left off: the newest class with something to watch
  // (the dashboard's own rule), else the most recent class's schedule entry.
  let continueItem: StudentToday["continueItem"] = null;
  for (const session of schedule.past) {
    const recording = recordings.find((item) => item.sessionId === session.id);
    if (recording) {
      continueItem = { title: recording.title, detail: `Recording · ${clock.shortDate.format(session.startsAt)}`, href: watchPath(recording.recordingId), external: false };
      break;
    }
    const link = external.find((item) => item.sessionId === session.id && (item.url || item.bunnyVideoId));
    if (link?.bunnyVideoId || link?.url) {
      continueItem = {
        title: link.title,
        detail: `Recording · ${clock.shortDate.format(session.startsAt)}`,
        href: link.bunnyVideoId ? `${SCHEDULE_LINK}#recordings` : link.url!,
        external: !link.bunnyVideoId,
      };
      break;
    }
  }

  const held = schedule.past.filter((session) => session.phase === "past").length;
  const total = held + schedule.upcoming.filter((session) => session.phase !== "cancelled").length;

  return {
    firstName,
    zone: clock.zoneName,
    enrolled: true,
    // A code with no config entry shows nothing rather than a raw code.
    partner: partnerByCode(order?.partnerCode)?.name ?? null,
    fee,
    nextClass,
    todayTask,
    continueItem,
    course: {
      title: SIRAH_TITLE,
      href: CLASSROOM_LINK,
      classesDone: held,
      classesTotal: total,
      nextUp: next ? { label: next.title, href: SCHEDULE_LINK } : null,
      newActivity: unread,
    },
    tasks: { submitted, total: items.length },
  };
}
