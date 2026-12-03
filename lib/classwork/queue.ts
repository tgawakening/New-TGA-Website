import "server-only";
import { prisma } from "@/lib/prisma";
import { canReviewSubmission, type Reviewer } from "./policy";
import { parseStatus, READY_TO_RELEASE, UNREVIEWED } from "./status";

/* The cross-class Review Queue (Part C). Staff see every class; a teacher sees
 * only submissions canReviewSubmission allows them. Each row is one task with
 * work waiting; per-teacher totals and the age of the oldest unreviewed
 * submission come from the same rows. The "teacher" of a task is the host of
 * its session (or its recording's session). */

export type QueueTask = {
  taskId: string;
  title: string;
  className: string;
  classStartsAt: string | null;
  cohort: string | null;
  teacher: string;
  teacherKey: string;
  unreviewed: number;
  ready: number;
  oldestUnreviewedAt: string | null;
};

export type QueueData = {
  tasks: QueueTask[];
  teachers: { key: string; name: string; unreviewed: number; ready: number; oldestUnreviewedAt: string | null }[];
  cohorts: string[];
  totals: { unreviewed: number; ready: number; oldestUnreviewedAt: string | null };
};

export async function reviewQueue(reviewer: Reviewer | null, filters: { cohort?: string | null; teacher?: string | null } = {}): Promise<QueueData> {
  const empty: QueueData = { tasks: [], teachers: [], cohorts: [], totals: { unreviewed: 0, ready: 0, oldestUnreviewedAt: null } };
  if (!reviewer) return empty;
  const statuses = [...UNREVIEWED, ...READY_TO_RELEASE];
  const rows = await prisma.lmsTaskSubmission.findMany({
    where: { OR: [{ status: { in: statuses } }, { status: null }] },
    select: {
      id: true,
      taskId: true,
      studentId: true,
      status: true,
      submittedAt: true,
      task: {
        select: {
          title: true,
          session: { select: { title: true, startsAt: true, cohortId: true, zoomHost: { select: { email: true } } } },
          recording: { select: { session: { select: { title: true, startsAt: true, cohortId: true, zoomHost: { select: { email: true } } } } } },
          externalRecording: { select: { title: true } },
        },
      },
    },
    orderBy: { submittedAt: "asc" },
    take: 5000,
  });
  const allowed: typeof rows = [];
  for (const row of rows) if (await canReviewSubmission(reviewer, { id: row.id, taskId: row.taskId, studentId: row.studentId })) allowed.push(row);

  const hostEmails = [...new Set(allowed.flatMap((r) => [r.task.session?.zoomHost.email, r.task.recording?.session.zoomHost.email]).filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase()))];
  const users = hostEmails.length ? await prisma.user.findMany({ where: { email: { in: hostEmails } }, select: { email: true, fullName: true } }) : [];
  const nameByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.fullName]));

  const byTask = new Map<string, QueueTask>();
  for (const row of allowed) {
    const session = row.task.session ?? row.task.recording?.session ?? null;
    const email = session?.zoomHost.email.toLowerCase() ?? null;
    const entry =
      byTask.get(row.taskId) ??
      ({
        taskId: row.taskId,
        title: row.task.title,
        className: session?.title ?? row.task.externalRecording?.title ?? "Recording task",
        classStartsAt: session?.startsAt.toISOString() ?? null,
        cohort: session?.cohortId ?? null,
        teacher: email ? (nameByEmail.get(email) ?? email.split("@")[0]) : "No class teacher",
        teacherKey: email ?? "none",
        unreviewed: 0,
        ready: 0,
        oldestUnreviewedAt: null,
      } satisfies QueueTask);
    const status = parseStatus(row.status);
    if (UNREVIEWED.includes(status)) {
      entry.unreviewed += 1;
      const at = row.submittedAt.toISOString();
      if (!entry.oldestUnreviewedAt || at < entry.oldestUnreviewedAt) entry.oldestUnreviewedAt = at;
    } else entry.ready += 1;
    byTask.set(row.taskId, entry);
  }

  const everything = [...byTask.values()];
  const cohorts = [...new Set(everything.map((t) => t.cohort).filter((c): c is string => Boolean(c)))].sort();
  const tasks = everything
    .filter((t) => (!filters.cohort || t.cohort === filters.cohort) && (!filters.teacher || t.teacherKey === filters.teacher))
    .sort((a, b) => (a.oldestUnreviewedAt ?? "9").localeCompare(b.oldestUnreviewedAt ?? "9"));

  const teachers = new Map<string, QueueData["teachers"][number]>();
  for (const t of everything.filter((t) => !filters.cohort || t.cohort === filters.cohort)) {
    const agg = teachers.get(t.teacherKey) ?? { key: t.teacherKey, name: t.teacher, unreviewed: 0, ready: 0, oldestUnreviewedAt: null };
    agg.unreviewed += t.unreviewed;
    agg.ready += t.ready;
    if (t.oldestUnreviewedAt && (!agg.oldestUnreviewedAt || t.oldestUnreviewedAt < agg.oldestUnreviewedAt)) agg.oldestUnreviewedAt = t.oldestUnreviewedAt;
    teachers.set(t.teacherKey, agg);
  }
  const oldest = tasks.map((t) => t.oldestUnreviewedAt).filter((v): v is string => Boolean(v)).sort()[0] ?? null;
  return {
    tasks,
    teachers: [...teachers.values()].sort((a, b) => b.unreviewed - a.unreviewed),
    cohorts,
    totals: { unreviewed: tasks.reduce((n, t) => n + t.unreviewed, 0), ready: tasks.reduce((n, t) => n + t.ready, 0), oldestUnreviewedAt: oldest },
  };
}
