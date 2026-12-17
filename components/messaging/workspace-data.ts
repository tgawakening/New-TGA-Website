import "server-only";
import { prisma } from "@/lib/prisma";
import { authorizeDirect, messagingActor, type MessagingActor } from "@/lib/messaging/access";
import { listConversations } from "@/lib/messaging/queries";
import { cohortProgress, progressScope, teacherProgressCohorts } from "@/lib/lms/student-progress";
import { cohortStudents } from "@/lib/lms/cohort-students";
import { sirahStudentCohortAccess } from "@/lib/lms/access";
import { SIRAH_BATCH } from "@/lib/sirah/catalog";

/** Read-only display context for the messages page. The live list, thread,
 * read state and sends all go through /api/v1; this only resolves the names,
 * cohort, progress and task context those endpoints deliberately omit, for
 * conversations the viewer is authorized for right now. */

const SUPER_ADMIN_KEY = "system:super-admin";
const OFFICE = "Sīrah office";

export type Person = { name: string; email: string | null; kind: "STUDENT" | "STAFF"; label: string; userId: string | null };
export type TaskRef = { id: string; title: string };
export type ThreadContext = {
  id: string;
  cohort: string;
  cohortLabel: string;
  counterpart: Person;
  progress: { percent: number; done: number; total: number } | null;
  counterpartRead: string;
  reminderTasks: TaskRef[];
  appreciateTasks: TaskRef[];
  reviewTaskId: string | null;
};
export type Contact = { key: string; cohort: string; cohortLabel: string; person: Person; studentId: string; staffUserId: string | null };
export type BroadcastNote = { kind: "REMINDER" | "APPRECIATION"; taskTitle: string | null };
export type ListSummary = {
  id: string;
  lastReadSequence: string;
  unread: number;
  lastMessage: { id: string; body: string | null; sequence: string; senderPrincipalId: string; createdAt: string; deletedAt: string | null } | null;
};
export type MessagingWorkspace = {
  viewer: { principalId: string; role: MessagingActor["role"]; email: string; isStaff: boolean };
  threads: ThreadContext[];
  initialList: ListSummary[];
  contacts: Contact[];
  broadcasts: Record<string, BroadcastNote>;
};

export function cohortLabel(cohort: string) {
  if (cohort === SIRAH_BATCH) return "Beyond Chronology";
  return cohort.split(/[-_\s]+/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(" ");
}

const staffLabel = (role: string) => (role === "MANAGER" ? "Manager" : role === "SUPER_ADMIN" ? OFFICE : "Teacher");

type Progress = NonNullable<Awaited<ReturnType<typeof cohortProgress>>>;
function studentProgress(data: Progress | null, studentId: string) {
  if (!data) return { progress: null, reminderTasks: [], appreciateTasks: [], reviewTaskId: null };
  const available = data.tasks.filter(task => task.available);
  const mine = data.submissions.filter(entry => entry.studentId === studentId);
  const submitted = new Set(mine.map(entry => entry.taskId));
  const newestFirst = [...available].reverse();
  const done = available.filter(task => submitted.has(task.id)).length;
  const latest = [...mine].sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime())[0];
  return {
    progress: { done, total: available.length, percent: available.length ? Math.round((done / available.length) * 100) : 0 },
    reminderTasks: newestFirst.filter(task => !submitted.has(task.id)).map(task => ({ id: task.id, title: task.title })),
    appreciateTasks: newestFirst.filter(task => submitted.has(task.id)).map(task => ({ id: task.id, title: task.title })),
    reviewTaskId: latest?.taskId ?? null,
  };
}

/** Cohorts whose students this staff member may start a thread with. */
async function staffCohorts(actor: MessagingActor) {
  if (actor.role === "TEACHER") return teacherProgressCohorts({ id: actor.userId ?? "", email: actor.email });
  return (await progressScope("admin"))?.cohorts ?? [];
}

export async function loadMessagingWorkspace(): Promise<MessagingWorkspace | null> {
  const actor = await messagingActor();
  if (!actor) return null;
  const isStaff = actor.role !== "STUDENT";

  const memberships = await prisma.conversationParticipant.findMany({ where: { principalId: actor.principalId, leftAt: null }, select: { conversationId: true }, take: 500 });
  const authorized = (await Promise.all(memberships.map(row => authorizeDirect(actor, row.conversationId)))).filter((row): row is NonNullable<typeof row> => Boolean(row));

  const progressByCohort = new Map<string, Progress | null>();
  const progressFor = async (cohort: string) => {
    if (!progressByCohort.has(cohort)) progressByCohort.set(cohort, await cohortProgress(cohort).catch(() => null));
    return progressByCohort.get(cohort) ?? null;
  };

  const threads: ThreadContext[] = [];
  for (const conversation of authorized) {
    const cohort = conversation.contextId!;
    const other = conversation.participants.find(participant => participant.principalId !== actor.principalId);
    if (!other) continue;
    const user = other.principal.user;
    const office = other.principal.principalKey === SUPER_ADMIN_KEY && !other.principal.userId;
    const kind = other.role === "STUDENT" ? "STUDENT" : "STAFF";
    const counterpart: Person = {
      name: office ? OFFICE : user?.fullName || user?.email || "Member",
      email: office ? null : user?.email ?? null,
      kind,
      label: kind === "STUDENT" ? "Student" : staffLabel(other.role),
      userId: user?.id ?? null,
    };
    const extra = kind === "STUDENT" && isStaff && user ? studentProgress(await progressFor(cohort), user.id) : { progress: null, reminderTasks: [], appreciateTasks: [], reviewTaskId: null };
    threads.push({ id: conversation.id, cohort, cohortLabel: cohortLabel(cohort), counterpart, counterpartRead: other.lastReadSequence.toString(), ...extra });
  }

  const broadcastRows = threads.length ? await prisma.message.findMany({
    where: { conversationId: { in: threads.map(thread => thread.id) }, broadcastId: { not: null } },
    select: { id: true, broadcast: { select: { kind: true, taskId: true } } },
  }) : [];
  const taskIds = [...new Set(broadcastRows.map(row => row.broadcast?.taskId).filter((id): id is string => Boolean(id)))];
  const titles = new Map((taskIds.length ? await prisma.lmsTask.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true } }) : []).map(task => [task.id, task.title]));
  const broadcasts: Record<string, BroadcastNote> = {};
  for (const row of broadcastRows) {
    if (row.broadcast?.kind === "REMINDER" || row.broadcast?.kind === "APPRECIATION") broadcasts[row.id] = { kind: row.broadcast.kind, taskTitle: row.broadcast.taskId ? titles.get(row.broadcast.taskId) ?? null : null };
  }

  // People the viewer may open a new thread with and has no thread with yet.
  const existing = new Set(threads.map(thread => `${thread.cohort}:${thread.counterpart.userId ?? "office"}`));
  const contacts: Contact[] = [];
  if (isStaff) {
    for (const cohort of await staffCohorts(actor)) {
      for (const student of await cohortStudents(cohort)) {
        if (student.id === actor.userId || existing.has(`${cohort}:${student.id}`)) continue;
        contacts.push({ key: `${cohort}:${student.id}`, cohort, cohortLabel: cohortLabel(cohort), studentId: student.id, staffUserId: actor.role === "SUPER_ADMIN" ? null : actor.userId, person: { name: student.fullName || student.email, email: student.email, kind: "STUDENT", label: "Student", userId: student.id } });
      }
    }
  } else if (actor.userId) {
    const access = await sirahStudentCohortAccess(actor.userId);
    const cohort = access.allowed ? access.cohortId : null;
    if (cohort) {
      const sessions = await prisma.lmsSession.findMany({ where: { cohortId: cohort }, select: { zoomHost: { select: { email: true, active: true } } } });
      const emails = [...new Set(sessions.filter(row => row.zoomHost?.active).map(row => row.zoomHost!.email.trim().toLowerCase()))];
      const teachers = emails.length ? await prisma.user.findMany({ where: { email: { in: emails }, status: "ACTIVE", role: { not: "SIRAH_VIEWER" } }, select: { id: true, fullName: true, email: true } }) : [];
      for (const teacher of teachers) {
        if (teacher.id === actor.userId || existing.has(`${cohort}:${teacher.id}`)) continue;
        contacts.push({ key: `${cohort}:${teacher.id}`, cohort, cohortLabel: cohortLabel(cohort), studentId: actor.userId, staffUserId: teacher.id, person: { name: teacher.fullName || teacher.email, email: teacher.email, kind: "STAFF", label: "Teacher", userId: teacher.id } });
      }
      if (!existing.has(`${cohort}:office`)) contacts.push({ key: `${cohort}:office`, cohort, cohortLabel: cohortLabel(cohort), studentId: actor.userId, staffUserId: null, person: { name: OFFICE, email: null, kind: "STAFF", label: OFFICE, userId: null } });
    }
  }

  const list = await listConversations(actor, null, 100);
  const initialList: ListSummary[] = list.items.map(item => ({
    id: item.id,
    lastReadSequence: item.lastReadSequence,
    unread: item.unread,
    lastMessage: item.lastMessage ? { id: item.lastMessage.id, body: item.lastMessage.body, sequence: item.lastMessage.sequence, senderPrincipalId: item.lastMessage.senderPrincipalId, createdAt: item.lastMessage.createdAt.toISOString(), deletedAt: item.lastMessage.deletedAt?.toISOString() ?? null } : null,
  }));

  return { viewer: { principalId: actor.principalId, role: actor.role, email: actor.email, isStaff }, threads, initialList, contacts, broadcasts };
}
