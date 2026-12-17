import "server-only";
import { prisma } from "@/lib/prisma";
import { hostsForIdentity, lmsSessionsAvailable, teacherSessions } from "@/lib/lms/schedule";
import { teacherProgressCohorts } from "@/lib/lms/student-progress";
import { cohortStudents } from "@/lib/lms/cohort-students";
import { tasksAvailable } from "@/lib/lms/tasks";
import type { ClassroomClock } from "@/components/indigo/classroom/clock";
import { toClassItem, zonedDayRange } from "./time";
import { unreadMessagesForViewer } from "./messages";
import type { TeacherToday } from "./types";

const PORTAL = "/seerah/classroom/teaching";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Submissions in the last 7 days from students in the teacher's cohorts, on
 * tasks of those cohorts (the same scope teacherMayReadSubmission allows).
 * There is no reviewed/unreviewed flag on a submission yet, so this is the
 * honest "recently handed in" count, not a review queue. */
async function recentSubmissions(cohorts: string[], now: Date) {
  if (!cohorts.length || !(await tasksAvailable())) return 0;
  const since = new Date(now.getTime() - WEEK_MS);
  let total = 0;
  for (const cohort of cohorts) {
    const students = await cohortStudents(cohort, now);
    if (!students.length) continue;
    total += await prisma.lmsTaskSubmission.count({
      where: {
        submittedAt: { gte: since },
        studentId: { in: students.map((student) => student.id) },
        task: {
          OR: [
            { session: { is: { cohortId: cohort } } },
            { recording: { is: { session: { cohortId: cohort } } } },
            { externalRecording: { is: { kind: "LINK", contentType: "video/x-external-recording", parentRecordingId: null, OR: [{ session: { is: { cohortId: cohort } } }, { sessionId: null, cohortId: null }] } } },
          ],
        },
      },
    });
  }
  return total;
}

export async function loadTeacherToday(identity: { id: string; email: string }, firstName: string, clock: ClassroomClock, now = new Date()): Promise<TeacherToday> {
  const base: TeacherToday = { firstName, zone: clock.zoneName, classesToday: [], nextClass: null, recentSubmissions: 0, cohorts: 0, unreadMessages: null };
  if (!(await lmsSessionsAvailable())) return base;
  const hosts = await hostsForIdentity(identity);
  if (!hosts.length) return base;

  const { start, end } = zonedDayRange(now, clock.timeZone);
  const [sessions, cohorts, unread] = await Promise.all([
    teacherSessions(hosts.map((host) => host.id), now),
    teacherProgressCohorts(identity),
    unreadMessagesForViewer(),
  ]);
  const all = [...sessions.upcoming, ...sessions.past];
  const today = all
    .filter((session) => session.startsAt >= start && session.startsAt < end)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const next = sessions.upcoming.find((session) => session.startsAt >= end && session.phase !== "cancelled");

  return {
    ...base,
    classesToday: today.map((session) => toClassItem(session, clock, PORTAL)),
    nextClass: next ? toClassItem(next, clock, PORTAL) : null,
    recentSubmissions: await recentSubmissions(cohorts, now),
    cohorts: cohorts.length,
    unreadMessages: unread,
  };
}
