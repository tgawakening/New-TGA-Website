import "server-only";
import { getCurrentAdmin } from "@/lib/auth/admin-session";
import { getSessionIdentity } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { teacherProgressCohorts } from "@/lib/lms/student-progress";
import { cohortStudents } from "@/lib/lms/cohort-students";
import { mayAccessDirectConversation, type MessagingRole, type PolicyMember } from "./policy";

const SUPER_ADMIN_KEY = "system:super-admin";
export type MessagingActor = { principalId: string; userId: string | null; role: MessagingRole; email: string };

/** A client never supplies its own identity. The signed super-admin session is
 * accepted only when there is no conflicting signed-in user identity. */
export async function messagingActor(): Promise<MessagingActor | null> {
  const [user, admin] = await Promise.all([getSessionIdentity(), getCurrentAdmin()]);
  if (admin && (!user || user.email.trim().toLowerCase() === admin.email.trim().toLowerCase())) {
    const principal = await prisma.messagingPrincipal.upsert({ where: { principalKey: SUPER_ADMIN_KEY }, update: {}, create: { principalKey: SUPER_ADMIN_KEY } });
    return { principalId: principal.id, userId: null, role: "SUPER_ADMIN", email: admin.email };
  }
  if (!user || user.role === "SIRAH_VIEWER") return null;
  const role = user.role === "SIRAH_REVIEWER" ? "MANAGER" : (await teacherProgressCohorts(user)).length ? "TEACHER" : "STUDENT";
  const principal = await prisma.messagingPrincipal.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id, principalKey: `user:${user.id}` } });
  return { principalId: principal.id, userId: user.id, role, email: user.email };
}

/** Resolve each participant from current server-side records. Student
 * enrollment follows the same paid, active rule as the existing roster. */
export async function authorizeDirect(actor: MessagingActor, conversationId: string) {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, include: { participants: { include: { principal: { include: { user: true } } } } } });
  if (!conversation || conversation.type !== "DIRECT" || conversation.archivedAt || conversation.contextType !== "COHORT" || !conversation.contextId) return null;
  const cohort = conversation.contextId;
  const students = await cohortStudents(cohort);
  const members: PolicyMember[] = await Promise.all(conversation.participants.map(async participant => {
    const { principal } = participant;
    if (participant.leftAt) return { principalId: principal.id, role: "STUDENT" as const, active: false, cohorts: [] };
    if (principal.principalKey === SUPER_ADMIN_KEY && !principal.userId) return { principalId: principal.id, role: "SUPER_ADMIN" as const, active: true, cohorts: [] };
    const user = principal.user;
    if (!user || user.status !== "ACTIVE") return { principalId: principal.id, role: "STUDENT" as const, active: false, cohorts: [] };
    // The role on the membership identifies the relationship, but authority is
    // always revalidated against current account and host records.
    if (participant.role === "STUDENT") return { principalId: principal.id, role: "STUDENT" as const, active: true, cohorts: students.some(student => student.id === user.id) ? [cohort] : [] };
    if (user.role === "SIRAH_REVIEWER") return { principalId: principal.id, role: "MANAGER" as const, active: true, cohorts: [] };
    if (user.role === "SIRAH_VIEWER") return { principalId: principal.id, role: "STUDENT" as const, active: false, cohorts: [] };
    const cohorts = await teacherProgressCohorts(user);
    return { principalId: principal.id, role: "TEACHER" as const, active: true, cohorts };
  }));
  return mayAccessDirectConversation(actor.principalId, cohort, members) ? conversation : null;
}
